import type { ChildProcess } from "node:child_process";
import { DEV_APP } from "nativium/internal/hosts";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { devShell } from "#cli/build";
import { Controller } from "#core/dev/index";
import { adbPath, emulator } from "./adb.ts";
import { simctl } from "./simctl.ts";

const root = path.resolve(import.meta.dirname, "..");
const app = path.join(root, "apps/counter");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const device = process.env.SN_DEVICE;
const udid = process.env.SN_SIMULATOR_UDID;
if (device == null || (udid == null && process.env.ANDROID_SERIAL == null))
  throw new Error(
    "run this under heavy.ts with --device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device",
  );
const PORT = 5391;
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const platform = serial == null ? "ios" : "android";
const url = `http://localhost:${PORT}/`;
const first = `${device} 1`;
const second = `${device} 2`;

function adb(...args: Array<string>): string {
  return execFileSync(adbPath(), ["-s", serial ?? "", ...args], {
    encoding: "utf8",
  });
}

async function serve(): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [CLI, "dev", platform, "--on", device ?? "", "--port", String(PORT)],
    { cwd: app, stdio: ["ignore", "pipe", "pipe"] },
  );
  const output: Array<string> = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the dev server didn't start:\n${output.join("")}`));
    }, 900_000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output.push(String(chunk));
        process.stderr.write(chunk);
        const text = output.join("");
        if (!/Local:\s+http:\/\/[^\s:]+:\d+\//.test(text)) return;
        clearTimeout(timer);
        if (text.includes(`:${PORT}/`)) resolve();
        else
          reject(
            new Error(`the dev server didn't take port ${PORT}:\n${text}`),
          );
      });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(`the dev server exited with ${code}:\n${output.join("")}`),
      );
    });
  });
  return child;
}

async function launchWindows(id: string): Promise<void> {
  if (platform === "ios") {
    simctl([
      "launch",
      "--terminate-running-process",
      udid ?? "",
      id,
      "-nativiumServer",
      url,
      "-nativiumWindows",
      "2",
    ]);
    return;
  }
  adb("reverse", `tcp:${PORT}`, `tcp:${PORT}`);
  adb("shell", "wm", "size", "2560x1600");
  adb("shell", "wm", "density", "320");
  adb(
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    `${id}/${DEV_APP}.DevActivity`,
    "--es",
    "nativiumServer",
    url,
    "--es",
    "nativiumDevice",
    device ?? "",
    "--ei",
    "nativiumWindows",
    "2",
  );
}

async function isEventually(
  isDone: () => Promise<boolean>,
  timeout = 120_000,
): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await isDone()) return true;
    } catch {}
    await delay(250);
  }
  return false;
}

execFileSync(
  process.execPath,
  [path.join(root, "scripts", `build-dev-${platform}.ts`), "--device", device],
  { stdio: "inherit" },
);
const results: Array<[string, boolean]> = [];
const server = await serve();
let controller: Controller;
try {
  controller = await Controller.connect(url);
} catch (error) {
  server.kill("SIGINT");
  throw error;
}
async function closing(): Promise<never> {
  await controller.closed();
  throw new Error("the dev server closed its connection");
}
const closed = closing();
const drive = async (
  op: "eval" | "tap",
  args: Array<string>,
  on: string,
): Promise<unknown> => Promise.race([controller.drive(op, args, on), closed]);
const evaluate = async (on: string, code: string): Promise<unknown> =>
  drive("eval", [code], on);
const check = (name: string, isPassing: boolean): void => {
  results.push([name, isPassing]);
  process.stdout.write(`${isPassing ? "ok" : "FAILED"} ${name}\n`);
};
const COUNT = 'document.querySelector(".count")?.textContent';
const { id } = await devShell(app, platform);
try {
  await isEventually(
    async () => (await evaluate(device, COUNT)) === "0",
    600_000,
  );
  await launchWindows(id);
  check(
    "both windows load",
    await isEventually(
      async () =>
        (await evaluate(first, COUNT)) === "0" &&
        (await evaluate(second, COUNT)) === "0",
    ),
  );

  await evaluate(first, 'globalThis.mark = "first"; document.title = "One"');
  check(
    "each window has its own realm and document",
    (await evaluate(
      second,
      "[typeof globalThis.mark, document.title].join()",
    )) === "undefined,Counter",
  );

  await evaluate(
    second,
    'globalThis.stored = []; addEventListener("storage", (event) => stored.push([event.key, event.newValue, event.storageArea === localStorage].join()))',
  );
  await evaluate(
    first,
    'globalThis.stored = []; addEventListener("storage", (event) => stored.push(event.key)); sessionStorage.setItem("tab", "first"); localStorage.setItem("shared", String(Date.now()))',
  );
  check(
    "a localStorage write fires storage in the other window only",
    await isEventually(
      async () =>
        /^shared,\d+,true$/.test(
          String(await evaluate(second, 'stored.join("|")')),
        ) && (await evaluate(first, "stored.length")) === 0,
      10_000,
    ),
  );
  check(
    "sessionStorage stays in its window",
    (await evaluate(second, 'String(sessionStorage.getItem("tab"))')) ===
      "null" &&
      (await evaluate(first, 'sessionStorage.getItem("tab")')) === "first",
  );

  await evaluate(
    second,
    'globalThis.heard = []; globalThis.channel = new BroadcastChannel("windows"); channel.onmessage = (event) => heard.push(event.data.from)',
  );
  await evaluate(
    first,
    'globalThis.heard = []; globalThis.channel = new BroadcastChannel("windows"); channel.onmessage = (event) => heard.push(event.data.from); channel.postMessage({ from: "first" })',
  );
  check(
    "BroadcastChannel reaches the other window",
    await isEventually(
      async () =>
        (await evaluate(second, "heard.join()")) === "first" &&
        (await evaluate(first, "heard.length")) === 0,
      10_000,
    ),
  );

  await drive("tap", [".plus"], first);
  await drive("tap", [".plus"], first);
  await drive("tap", [".plus"], second);
  check(
    "taps reach only their window",
    await isEventually(
      async () =>
        (await evaluate(first, COUNT)) === "2" &&
        (await evaluate(second, COUNT)) === "1",
      10_000,
    ),
  );

  const FRAMES =
    "globalThis.drawn = 0; { const tick = () => { drawn++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }";
  await evaluate(first, FRAMES);
  await evaluate(second, FRAMES);
  check(
    "both windows draw frames",
    await isEventually(
      async () =>
        Number(await evaluate(first, "drawn")) > 10 &&
        Number(await evaluate(second, "drawn")) > 10,
      10_000,
    ),
  );

  const MEASURE =
    '{ const context = document.createElement("canvas").getContext("2d"); context.font = "20px sans-serif"; context.measureText("abc").width; }';
  check(
    "canvas text measures in both windows",
    Number(await evaluate(first, MEASURE)) > 0 &&
      Number(await evaluate(second, MEASURE)) > 0,
  );
} finally {
  controller.close();
  server.kill("SIGINT");
  if (platform === "ios") {
    try {
      simctl(["terminate", udid ?? "", id]);
    } catch {}
  } else {
    adb("shell", "am", "force-stop", id);
    adb("reverse", "--remove-all");
    adb("shell", "wm", "size", "reset");
    adb("shell", "wm", "density", "reset");
  }
}
process.exitCode = results.every(([, isPassing]) => isPassing) ? 0 : 1;
