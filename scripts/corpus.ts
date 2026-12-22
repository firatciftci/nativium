import type { ChildProcess } from "node:child_process";
import { sourceStamp } from "nativium/internal/stamp";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { Controller, Device } from "#core/dev/index";
import type { Result } from "#corpus/probe";
import { devAppId } from "#cli/build";
import { shareNewToken } from "#core/dev/token";
import { phone, PHONE_ARGS } from "#oracle/phone";
import { adb, emulator } from "./adb.ts";
import { leased, simctl } from "./simctl.ts";

shareNewToken();

type Lane = "chromium" | "headless" | "ios" | "android";

const repo = path.resolve(import.meta.dirname, "..");
const app = path.join(repo, "apps/corpus");
const LANES = new Set<string>(["chromium", "headless", "ios", "android"]);
const [laneArgument = "headless", ...picked] = process.argv.slice(2);
if (!LANES.has(laneArgument))
  throw new Error(`the lane is one of ${[...LANES].join(", ")}`);
const lane = laneArgument as Lane;
const CLI = path.join(repo, "packages/cli/src/cli.ts");
const VITE = path.join(repo, "node_modules/vite/bin/vite.js");
const out = path.join(app, ".nativium/corpus");
const ROUTE_LIMIT = 90_000;
const RELEASE_KNOWN_UPSTREAM = new Set(["d3"]);
const isRelease = process.env.CORPUS_HUB != null;
mkdirSync(out, { recursive: true });

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function start(
  args: Array<string>,
  ready: RegExp,
  log: string,
): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(process.execPath, args, {
    cwd: app,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output: Array<string> = [];
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the server didn't start:\n${output.join("")}`));
    }, 180_000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output.push(String(chunk));
        writeFileSync(path.join(out, log), output.join(""));
        const found = ready.exec(output.join(""))?.[1];
        if (found == null) return;
        clearTimeout(timer);
        resolve(found);
      });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the server exited with ${code}:\n${output.join("")}`));
    });
  });
  return { child, url };
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode != null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGINT");
  const outcome = await Promise.race([
    exited,
    delay(10_000, "timeout", { ref: false }),
  ]);
  if (outcome === "timeout") child.kill("SIGKILL");
}

function timedOut(name: string, ms: number): Result {
  return {
    name,
    ok: false,
    failures: [`no result after ${ms / 1000} s`],
    observed: {},
    ms,
  };
}

async function inChromium(names: Array<string>): Promise<Array<Result>> {
  const server = await start(
    [VITE, "--port", "0"],
    /Local:\s+(http:\/\/\S+)/,
    "chromium-server.log",
  );
  const browser = await chromium.launch({
    args: [...PHONE_ARGS, "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const context = await browser.newContext(phone());
    const page = await context.newPage();
    const errors: Array<string> = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.goto(server.url);
    await page.waitForFunction(() => "corpus" in globalThis);
    type Corpus = {
      names: Array<string>;
      check: (name: string) => Promise<Result>;
      finish: (name: string) => Promise<Result>;
    };
    const all =
      names.length > 0
        ? names
        : await page.evaluate(
            () => (Reflect.get(globalThis, "corpus") as Corpus).names,
          );
    const results: Array<Result> = [];
    for (const name of all) {
      const result = await page.evaluate(
        async (route) =>
          (Reflect.get(globalThis, "corpus") as Corpus).check(route),
        name,
      );
      if (result.typing == null) {
        results.push(result);
        continue;
      }
      if (result.typing.text === "") await page.click(result.typing.selector);
      else await page.keyboard.type(result.typing.text, { delay: 20 });
      results.push(
        await page.evaluate(
          async (route) =>
            (Reflect.get(globalThis, "corpus") as Corpus).finish(route),
          name,
        ),
      );
    }
    for (const error of errors) say(`  page error: ${error}`);
    return results;
  } finally {
    await browser.close();
    await stop(server.child);
  }
}

async function connect(
  url: string,
  platform: string,
): Promise<{ controller: Controller; target: string }> {
  const { Controller: Client } = await import("#core/dev/index");
  const controller = await Client.connect(url);
  for (let attempt = 0; attempt < 240; attempt++) {
    const devices = await controller.devices();
    const device = devices.find(
      (candidate: Device) => candidate.platform === platform,
    );
    if (device != null) return { controller, target: device.id ?? device.name };
    await delay(500);
  }
  controller.close();
  throw new Error(`no ${platform} device connected to ${url}`);
}

async function autoplayPolicy(
  evaluate: (code: string) => Promise<unknown>,
  tap: () => Promise<unknown>,
): Promise<Result> {
  const started = performance.now();
  const created = await evaluate(
    "globalThis.corpusPolicy = new AudioContext(), corpusPolicy.state",
  );
  await tap();
  const resumed = await evaluate(
    "(async () => { await corpusPolicy.resume(); const state = corpusPolicy.state; await corpusPolicy.close(); return state; })()",
  );
  const observed = { created, resumed };
  const failures = [
    ...(created === "suspended"
      ? []
      : [`created is ${JSON.stringify(created)}, not "suspended"`]),
    ...(resumed === "running"
      ? []
      : [`resumed is ${JSON.stringify(resumed)}, not "running"`]),
  ];
  return {
    name: "autoplay-policy",
    ok: failures.length === 0,
    failures,
    observed,
    ms: Math.round(performance.now() - started),
  };
}

async function inNative(
  url: string,
  platform: string,
  names: Array<string>,
): Promise<Array<Result>> {
  const { controller, target } = await connect(url, platform);
  const evaluate = async (code: string): Promise<unknown> =>
    controller.drive("eval", [code], target);
  try {
    let all: Array<string> = [];
    for (let attempt = 0; attempt < 240; attempt++) {
      try {
        const found = await evaluate("globalThis.corpus?.names ?? null");
        if (Array.isArray(found)) {
          all = found.map(String);
          break;
        }
      } catch {}
      await delay(500);
    }
    if (all.length === 0) throw new Error("the corpus app didn't load");
    await evaluate(`globalThis.corpusServer = ${JSON.stringify(url)}`);
    const chosen = names.length > 0 ? names : all;
    const results: Array<Result> = [
      await autoplayPolicy(evaluate, async () =>
        controller.drive("tap", ["1", "1"], target),
      ),
    ];
    await controller.drive("autoplay", [], target);
    const settle = async (name: string): Promise<Result> => {
      const started = performance.now();
      while (performance.now() - started < ROUTE_LIMIT) {
        await delay(250);
        try {
          const found = (await evaluate(
            `corpus.result(${JSON.stringify(name)})`,
          )) as Result | null;
          if (found != null) return found;
        } catch {}
      }
      return timedOut(name, ROUTE_LIMIT);
    };
    for (const name of chosen) {
      await evaluate(`corpus.start(${JSON.stringify(name)})`);
      const result = await settle(name);
      if (result.typing == null) {
        results.push(result);
        continue;
      }
      const { selector, text } = result.typing;
      await controller.drive(
        text === "" ? "tap" : "type",
        text === "" ? [selector] : [selector, text],
        target,
      );
      await evaluate(`corpus.startFinish(${JSON.stringify(name)})`);
      results.push(await settle(name));
    }
    const logs = (await controller.drive("logs", ["400"], target)) as Array<{
      level: string;
      text: string;
    }>;
    const errors = logs.filter((line) => line.level === "error").slice(0, 20);
    for (const entry of errors)
      say(`  ${entry.level}: ${entry.text.slice(0, 300)}`);
    return results;
  } finally {
    controller.close();
  }
}

function deviceStamp(
  platform: "ios" | "android",
  udid: string,
  serial: string,
): string {
  try {
    if (platform === "ios") {
      const container = simctl([
        "get_app_container",
        udid,
        devAppId(app, "ios"),
        "app",
      ]).trim();
      return execFileSync(
        "plutil",
        [
          "-extract",
          "nativiumSourceStamp",
          "raw",
          path.join(container, "Info.plist"),
        ],
        { encoding: "utf8" },
      ).trim();
    }
    const dump = adb(serial, [
      "shell",
      "dumpsys",
      "package",
      devAppId(app, "android"),
    ]);
    return /versionName=(\S+)/.exec(dump)?.[1] ?? "";
  } catch {
    return "";
  }
}

async function onDevice(
  platform: "ios" | "android",
  names: Array<string>,
): Promise<Array<Result>> {
  const hub = process.env.CORPUS_HUB;
  if (hub != null) return inNative(hub, platform, names);
  const device = process.env.SN_DEVICE;
  const udid = leased(process.env.SN_SIMULATOR_UDID) ?? "";
  const serial = process.env.ANDROID_SERIAL ?? "";
  if (device == null || (platform === "ios" ? udid : serial) === "")
    throw new Error(
      "run this lane inside a device job, as node scripts/device-run.ts run --on <device> -- <command>, so that SN_DEVICE and SN_SIMULATOR_UDID or ANDROID_SERIAL name the device",
    );
  if (platform === "android") emulator(serial);
  if (deviceStamp(platform, udid, serial) !== sourceStamp(platform))
    execFileSync(
      process.execPath,
      [
        path.join(repo, "scripts", `build-dev-${platform}.ts`),
        "--device",
        device,
      ],
      { stdio: "inherit" },
    );
  const server = await start(
    [CLI, "dev", platform, "--on", device, "--port", "0"],
    /Local:\s+(http:\/\/\S+)/,
    `${platform}-server.log`,
  );
  try {
    return await inNative(server.url, platform, names);
  } finally {
    await stop(server.child);
    if (platform === "ios") simctl(["terminate", udid, devAppId(app, "ios")]);
    else adb(serial, ["shell", "am", "force-stop", devAppId(app, "android")]);
  }
}

async function inHeadless(names: Array<string>): Promise<Array<Result>> {
  const server = await start(
    [CLI, "dev", "headless", "--port", "0"],
    /Local:\s+(http:\/\/\S+)/,
    "headless-server.log",
  );
  try {
    return await inNative(server.url, "headless", names);
  } finally {
    await stop(server.child);
  }
}

function differences(
  result: Result,
  reference: Result | undefined,
): Array<string> {
  if (reference == null) return [];
  const lines: Array<string> = [];
  for (const [key, value] of Object.entries(reference.observed)) {
    const mine = JSON.stringify(result.observed[key]);
    if (mine !== JSON.stringify(value))
      lines.push(
        `${key} differs from Chromium: ${mine.slice(0, 400)} vs ${JSON.stringify(value).slice(0, 400)}`,
      );
  }
  return lines;
}

const reference = await inChromium(picked);
writeFileSync(
  path.join(out, "chromium.json"),
  JSON.stringify(reference, null, 2),
);
const byName = new Map(reference.map((result) => [result.name, result]));
const results =
  lane === "chromium"
    ? reference
    : lane === "headless"
      ? await inHeadless(picked)
      : await onDevice(lane, picked);
writeFileSync(path.join(out, `${lane}.json`), JSON.stringify(results, null, 2));

let failures = 0;
let upstream = 0;
for (const result of results) {
  const chrome = byName.get(result.name);
  const diff = lane === "chromium" ? [] : differences(result, chrome);
  const isOk = result.ok && diff.length === 0;
  if (!isOk && isRelease && RELEASE_KNOWN_UPSTREAM.has(result.name)) {
    upstream += 1;
    say(
      `upstream ${result.name} ${result.ms} ms (fails identically in the web production build; see tools/exclusions.yaml)`,
    );
    continue;
  }
  const note = chrome == null || chrome.ok ? "" : " (fails in Chromium too)";
  if (!isOk) failures += 1;
  say(
    `${isOk ? "ok  " : "FAIL"} ${result.name} ${result.ms} ms${isOk ? "" : note}`,
  );
  for (const line of [...result.failures, ...diff]) say(`     ${line}`);
}
say(
  `${lane}: ${results.length - failures - upstream} of ${results.length} passed${upstream > 0 ? `, ${upstream} failing upstream` : ""}`,
);
process.exitCode = failures > 0 ? 1 : 0;
