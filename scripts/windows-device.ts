import { DEV_ACTIVITY } from "nativium/internal/hosts";
import path from "node:path";
import process from "node:process";
import { devShell } from "#cli/build";
import { withToken } from "#core/dev/token";
import { adb as runAdb } from "./adb.ts";
import { isEventually, startDev, suiteExit, target } from "./device.ts";
import { simctl } from "./simctl.ts";
import { checkWebProcesses } from "./web-process.ts";

const root = path.resolve(import.meta.dirname, "..");
const app = path.join(root, "apps/counter");
const { platform, name: device, udid = "", serial = "" } = target();
const first = `${device} 1`;
const second = `${device} 2`;

function adb(...args: Array<string>): string {
  return runAdb(serial, args);
}

async function launchWindows(
  id: string,
  url: string,
  port: number,
): Promise<void> {
  if (platform === "ios") {
    simctl([
      "launch",
      "--terminate-running-process",
      udid,
      id,
      "-nativiumServer",
      url,
      "-nativiumWindows",
      "2",
    ]);
    return;
  }
  adb("reverse", `tcp:${port}`, `tcp:${port}`);
  adb("shell", "wm", "size", "2560x1600");
  adb("shell", "wm", "density", "320");
  adb(
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    `${id}/${DEV_ACTIVITY}`,
    "--es",
    "nativiumServer",
    url,
    "--es",
    "nativiumDevice",
    device,
    "--ei",
    "nativiumWindows",
    "2",
  );
}

const results: Array<[string, boolean]> = [];
const dev = await startDev(app, { launch: [platform], on: device });
const evaluate = async (on: string, code: string): Promise<unknown> =>
  dev.drive("eval", [code], on);
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "windows";
const check = (name: string, isPassing: boolean): void => {
  results.push([name, isPassing]);
  process.stdout.write(`${isPassing ? "ok" : "FAILED"} ${name}\n`);
  if (isControl && !isPassing && name === "taps reach only their window")
    process.stdout.write(
      `control detected: an extra tap in the second window failed "${name}"\n`,
    );
};
const COUNT = 'document.querySelector(".count")?.textContent';
const { id } = await devShell(app, platform);
try {
  await isEventually(
    async () => (await evaluate(device, COUNT)) === "0",
    600_000,
  );
  await checkWebProcesses(
    async (command, args) => dev.drive(command, args, device),
    check,
    id,
  );
  await launchWindows(id, withToken(dev.url), dev.port);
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

  await dev.drive("tap", [".plus"], first);
  await dev.drive("tap", [".plus"], first);
  await dev.drive("tap", [".plus"], second);
  if (isControl) await dev.drive("tap", [".plus"], second);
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
  await dev.close();
  if (platform === "ios") {
    try {
      simctl(["terminate", udid, id]);
    } catch {}
  } else {
    adb("shell", "am", "force-stop", id);
    adb("reverse", "--remove-all");
    adb("shell", "wm", "size", "reset");
    adb("shell", "wm", "density", "reset");
  }
}
process.exitCode = suiteExit(results);
