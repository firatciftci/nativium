#!/usr/bin/env node
import type { ViteDevServer } from "vite";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import type { Controller } from "#core/dev/index";
import { buildAndroid } from "#cli/android";
import { bundleApp } from "#cli/build";
import { runXcode, xcodeCache } from "#cli/hosts";
import { buildIos } from "#cli/ios";
import { shareNewToken, withToken } from "#core/dev/token";
import { nativeApi } from "#vite/integration";
import { notePackage, ownerOf, pinPackages } from "#vite/pinned";
import { adbPath, emulator, adb as guardedAdb } from "./adb.ts";
import { leased, simctl } from "./simctl.ts";

shareNewToken();

type Platform = "ios" | "android";
type Route = { href: string; total: number; longest: number };
type Rest = { dropped: number; hz: number; engineHz?: number };
type Report = {
  app: string;
  failures: Array<string>;
  coldStart: number | null;
  memoryPeak: number | null;
  rest: Rest | null;
  route: Route | null;
};
type Session = { controller: Controller; target: string };

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    route: { type: "string", default: "a[href]" },
    origin: { type: "string" },
  },
});
const [platformArgument = "", ...picked] = positionals;
if (platformArgument !== "ios" && platformArgument !== "android")
  throw new Error(
    "usage: pnpm verify:device ios|android [app name or folder...] [--route <link selector>] [--origin <url>]",
  );
const platform: Platform = platformArgument;
const repo = path.resolve(import.meta.dirname, "..");
const TEAM = process.env.NATIVIUM_TEAM ?? "55PN4MC8Q6";
const APPS = ["counter", "todo", "feed", "corpus"];
const simulator = process.env.SN_SIMULATOR_UDID;
const sdk =
  process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
const isInRepo = (file: string): boolean =>
  file.startsWith(`${repo}${path.sep}`);
const farm = mkdtempSync(path.join(tmpdir(), "verify-device-packages-"));
process.on("exit", () => {
  rmSync(farm, { recursive: true, force: true });
});
mkdirSync(path.join(farm, "node_modules", "@nativium"), { recursive: true });
writeFileSync(path.join(farm, "package.json"), "{}");
const folders = ["packages", "hosts"].flatMap((group) =>
  readdirSync(path.join(repo, group)).map((folder) =>
    path.join(repo, group, folder),
  ),
);
for (const folder of folders) {
  const manifest = path.join(folder, "package.json");
  if (!existsSync(manifest)) continue;
  const { name = "" } = JSON.parse(readFileSync(manifest, "utf8")) as {
    name?: string;
  };
  if (name.startsWith("@nativium/"))
    symlinkSync(folder, path.join(farm, "node_modules", name));
}
const pin = pinPackages(farm);
const farmURL = pathToFileURL(path.join(farm, "index.js")).href;
function exportTargets(target: unknown): Array<string> {
  if (typeof target === "string") return [target];
  if (target == null || typeof target !== "object") return [];
  return Object.values(target).flatMap((value) => exportTargets(value));
}

function bareSpecifier(file: string): string | null {
  const owner = ownerOf(path.dirname(file));
  if (
    owner == null ||
    !owner.name.startsWith("@nativium/") ||
    isInRepo(owner.root)
  )
    return null;
  const relative = `./${path.relative(owner.root, file).split(path.sep).join("/")}`;
  const { exports } = JSON.parse(
    readFileSync(path.join(owner.root, "package.json"), "utf8"),
  ) as { exports?: unknown };
  const entries: Array<[string, unknown]> =
    typeof exports === "string"
      ? [[".", exports]]
      : Object.entries(exports ?? {});
  for (const [key, target] of entries)
    for (const leaf of exportTargets(target)) {
      if (leaf === relative) return `${owner.name}${key.slice(1)}`;
      const [before = "", after = ""] = leaf.split("*", 2);
      if (
        leaf.includes("*") &&
        relative.startsWith(before) &&
        relative.endsWith(after)
      )
        return `${owner.name}${key
          .slice(1)
          .split("*")
          .join(
            relative.slice(before.length, relative.length - after.length),
          )}`;
    }
  return owner.name;
}

registerHooks({
  resolve(specifier, context, next) {
    const isOutside =
      context.parentURL?.startsWith("file:") === true &&
      !isInRepo(fileURLToPath(context.parentURL));
    const resolved = next(
      specifier,
      isOutside && specifier.startsWith("@nativium/")
        ? { ...context, parentURL: farmURL }
        : context,
    );
    if (!resolved.url.startsWith("file:")) return resolved;
    const bare = bareSpecifier(fileURLToPath(resolved.url));
    const pinned =
      bare == null ? resolved : next(bare, { ...context, parentURL: farmURL });
    notePackage(fileURLToPath(pinned.url));
    return pinned;
  },
});

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function run(command: string, args: Array<string>): string {
  return execFileSync(command, args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function plist(app: string, key: string): string {
  return run("plutil", [
    "-extract",
    key,
    "raw",
    path.join(app, "Info.plist"),
  ]).trim();
}

function iphone(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "verify-device-"));
  const out = path.join(folder, "devices.json");
  try {
    run("xcrun", ["devicectl", "list", "devices", "--json-output", out]);
    const listed = JSON.parse(readFileSync(out, "utf8")) as {
      result: {
        devices: Array<{
          hardwareProperties: {
            reality: string;
            udid: string;
            platform: string;
          };
          connectionProperties: { pairingState: string };
          deviceProperties: { name: string };
        }>;
      };
    };
    const phones = listed.result.devices.filter(
      (device) =>
        device.hardwareProperties.reality === "physical" &&
        device.hardwareProperties.platform === "iOS" &&
        device.connectionProperties.pairingState === "paired",
    );
    const [phone] = phones;
    if (phone == null || phones.length !== 1)
      throw new Error(`expected one paired iPhone, found ${phones.length}`);
    say(`iPhone: ${phone.deviceProperties.name}`);
    return phone.hardwareProperties.udid;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function physicalAndroid(listing: string): string {
  const phones = listing
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(
      ([serial = "", state]) =>
        state === "device" &&
        !serial.startsWith("emulator-") &&
        !serial.includes(":"),
    );
  const [phone] = phones;
  if (phone == null && /\sunauthorized\s/.test(listing))
    throw new Error(
      "the Android phone hasn't allowed USB debugging from this Mac yet; accept the prompt on the phone and run again",
    );
  if (phone == null)
    throw new Error(
      "no Android phone is connected over USB with USB debugging on (adb devices -l lists none)",
    );
  if (phones.length > 1)
    throw new Error(
      `${phones.length} Android phones are connected (${phones.map(([serial]) => serial).join(", ")}); connect only one`,
    );
  return phone[0] ?? "";
}

function androidSerial(): string {
  const leased = process.env.ANDROID_SERIAL;
  if (leased != null) {
    say(`Android device: ${leased}`);
    return emulator(leased);
  }
  say(
    "On the Android phone, turn on USB debugging and accept the Allow USB debugging prompt.",
  );
  const serial = physicalAndroid(run(adbPath(), ["devices", "-l"]));
  say(`Android phone: ${serial}`);
  return emulator(serial);
}

const device =
  platform === "android" ? androidSerial() : leased(simulator ?? iphone());
const isPhone = platform === "ios" && simulator == null;
const adb = (...args: Array<string>): string =>
  guardedAdb(device, args, { cwd: repo, stdio: ["ignore", "pipe", "inherit"] });

function hostAddress(): string {
  if (!isPhone) return "localhost";
  const addresses = Object.values(networkInterfaces()).flatMap(
    (list) => list ?? [],
  );
  for (const address of addresses)
    if (address.family === "IPv4" && !address.internal) return address.address;
  throw new Error("this Mac has no network address the iPhone can reach");
}

async function build(root: string, origin: string | null): Promise<string> {
  process.chdir(root);
  try {
    const bundled = await catchingRejections(async () =>
      bundleApp(root, {
        hasDriver: true,
        platform: platform === "android" ? "android" : "ios",
        ...(origin != null && { origin }),
      }),
    );
    const app = isPhone ? { ...bundled, id: "dev.nativium.verify" } : bundled;
    if (platform === "android")
      return buildAndroid(app, { debugKey: true })[0] ?? "";
    const [built = ""] = await buildIos(app, {
      simulator: simulator != null,
      team: undefined,
    });
    if (simulator != null) return built;
    const project = path.join(root, ".nativium/ios");
    runXcode(
      [
        "-project",
        path.join(project, `${app.product}.xcodeproj`),
        "-scheme",
        app.product,
        "-configuration",
        "Release",
        "-derivedDataPath",
        path.join(project, "build"),
        "-destination",
        `id=${device}`,
        "-allowProvisioningUpdates",
        "-allowProvisioningDeviceRegistration",
        `DEVELOPMENT_TEAM=${TEAM}`,
        "CODE_SIGN_STYLE=Automatic",
        ...(process.env.NATIVIUM_SIGNING_KEYCHAIN == null
          ? []
          : [
              `OTHER_CODE_SIGN_FLAGS=--keychain=${process.env.NATIVIUM_SIGNING_KEYCHAIN}`,
            ]),
        "-quiet",
        ...xcodeCache([root]),
        "build",
      ],
      root,
    );
    return path.join(
      project,
      "build/Build/Products/Release-iphoneos",
      `${app.product}.app`,
    );
  } finally {
    process.chdir(repo);
  }
}

function install(app: string): string {
  if (platform === "android") {
    adb("install", "-r", app);
    const tools = path.join(sdk, "build-tools");
    const latest = readdirSync(tools)
      .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .at(-1);
    return run(path.join(tools, latest ?? "", "aapt2"), [
      "dump",
      "packagename",
      app,
    ]).trim();
  }
  if (simulator == null)
    run("xcrun", [
      "devicectl",
      "device",
      "install",
      "app",
      "--device",
      device,
      app,
    ]);
  else simctl(["install", device, app]);
  return plist(app, "CFBundleIdentifier");
}

function launch(id: string, hub: string): number | null {
  if (platform === "android") {
    const { port } = new URL(hub);
    adb("reverse", `tcp:${port}`, `tcp:${port}`);
    const activity =
      adb("shell", "cmd", "package", "resolve-activity", "--brief", id)
        .trim()
        .split("\n")
        .at(-1) ?? "";
    const started = adb(
      "shell",
      "am",
      "start",
      "-W",
      "-S",
      "-n",
      activity.trim(),
      "--es",
      "nativiumServer",
      hub,
    );
    const total = /TotalTime:\s*(\d+)/.exec(started)?.[1];
    return total == null ? null : Number(total);
  }
  if (simulator == null)
    run("xcrun", [
      "devicectl",
      "device",
      "process",
      "launch",
      "--device",
      device,
      "--terminate-existing",
      id,
      "--",
      "-nativiumServer",
      hub,
    ]);
  else
    simctl([
      "launch",
      "--terminate-running-process",
      device,
      id,
      "-nativiumServer",
      hub,
    ]);
  return null;
}

function stopApp(id: string): void {
  try {
    if (platform === "android") adb("shell", "am", "force-stop", id);
    else if (simulator != null) simctl(["terminate", device, id]);
  } catch {}
}

async function attach(server: string, app: string): Promise<Session> {
  const { Controller: Client } = await import("#core/dev/index");
  const controller = await Client.connect(server);
  const started = performance.now();
  let hasAsked = false;
  while (performance.now() - started < 180_000) {
    const devices = await controller.devices();
    const found = devices.find((candidate) => candidate.platform === platform);
    if (found != null) return { controller, target: found.id ?? found.name };
    if (isPhone && !hasAsked && performance.now() - started > 10_000) {
      say(
        `  On the iPhone, tap Allow if ${app} asks to find devices on your local network, and keep the phone unlocked.`,
      );
      hasAsked = true;
    }
    await delay(500);
  }
  controller.close();
  throw new Error(`${app} didn't connect to ${server}`);
}

async function evaluate(session: Session, code: string): Promise<unknown> {
  return session.controller.drive("eval", [code], session.target);
}

async function didSettle(
  session: Session,
  code: string,
  label: string,
  failures: Array<string>,
): Promise<boolean> {
  const started = performance.now();
  let last: unknown = null;
  while (performance.now() - started < 15_000) {
    try {
      last = await evaluate(session, code);
      if (last === true) return true;
    } catch (error) {
      last = String(error);
    }
    await delay(250);
  }
  failures.push(`${label} (last: ${JSON.stringify(last)})`);
  return false;
}

async function paintedAt(session: Session): Promise<number | null> {
  const found = await evaluate(
    session,
    `(() => { const paint = performance.getEntriesByName("first-contentful-paint")[0]; return paint == null ? null : performance.timeOrigin + paint.startTime; })()`,
  );
  return typeof found === "number" ? found : null;
}

async function checkCounter(
  session: Session,
  failures: Array<string>,
): Promise<void> {
  const count = `document.querySelector(".count")?.textContent`;
  await didSettle(
    session,
    `${count} === "0"`,
    "the count starts at 0",
    failures,
  );
  await session.controller.drive(
    "tap",
    [".actions button:last-child"],
    session.target,
  );
  await didSettle(
    session,
    `${count} === "1"`,
    "a tap on + makes it 1",
    failures,
  );
}

async function checkTodo(
  session: Session,
  failures: Array<string>,
  relaunch: () => Promise<Session>,
): Promise<Session> {
  const title = `Check ${Date.now() % 100_000}`;
  const listed = `[...document.querySelectorAll("li")].some((item) => item.textContent.includes(${JSON.stringify(title)}))`;
  await didSettle(
    session,
    `document.querySelector("input.new") != null`,
    "the todo input shows",
    failures,
  );
  await session.controller.drive("type", ["input.new", title], session.target);
  await session.controller.drive("tap", ["button.add"], session.target);
  await didSettle(session, listed, "the new todo shows", failures);
  session.controller.close();
  const again = await relaunch();
  await didSettle(
    again,
    listed,
    "the todo is still there after a relaunch",
    failures,
  );
  return again;
}

async function checkFeed(
  session: Session,
  failures: Array<string>,
): Promise<void> {
  const posts = `document.querySelectorAll("article.post").length`;
  await didSettle(session, `${posts} > 0`, "the feed shows posts", failures);
  const before = Number(await evaluate(session, posts));
  const frames = await session.controller.drive(
    "frames",
    ["html", "6000", "2000"],
    session.target,
  );
  say(`  scroll: ${JSON.stringify(frames)}`);
  await didSettle(
    session,
    `${posts} > ${before}`,
    "scrolling loads more posts",
    failures,
  );
}

async function checkCorpus(
  server: string,
  failures: Array<string>,
): Promise<void> {
  const child = spawn(
    process.execPath,
    [path.join(repo, "scripts/corpus.ts"), platform],
    {
      cwd: repo,
      env: { ...process.env, CORPUS_HUB: server },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
  });
  const [code] = (await once(child, "close")) as [number | null];
  const lines = output.split("\n").filter((line) => line !== "");
  const failed = lines.filter((line) => /^(?:FAIL| {5})/.test(line));
  failures.push(...failed.map((line) => line.trim()));
  if (code !== 0 && failed.length === 0)
    failures.push(`the corpus check exited with code ${code}`);
  say(`  ${lines.at(-1) ?? "the corpus printed nothing"}`);
}

function displayInterval(): number {
  const rate = /mActiveRenderFrameRate=([\d.]+)/.exec(
    adb("shell", "dumpsys", "display"),
  )?.[1];
  if (rate == null) throw new Error("dumpsys display printed no frame rate");
  return 1000 / Number(rate);
}

function missedVsyncs(framestats: string): Rest {
  const lines = framestats.split("\n");
  const start = lines.findIndex((line) => line.startsWith("---PROFILEDATA---"));
  if (start === -1) throw new Error("dumpsys gfxinfo printed no frame data");
  const header = (lines[start + 1] ?? "").split(",");
  const flags = header.indexOf("Flags");
  const vsync = header.indexOf("IntendedVsync");
  const interval = header.indexOf("FrameInterval");
  const fallback = displayInterval();
  const frames: Array<{ time: number; interval: number }> = [];
  const rows = lines.slice(start + 2);
  for (const line of rows) {
    if (line.startsWith("---PROFILEDATA---")) break;
    const cells = line.split(",").map(Number);
    if (cells.length < header.length - 1 || cells[flags] !== 0) continue;
    const reported = (cells[interval] ?? 0) / 1e6;
    frames.push({
      time: (cells[vsync] ?? 0) / 1e6,
      interval: reported > 0 ? reported : fallback,
    });
  }
  let dropped = 0;
  for (const [index, frame] of frames.entries()) {
    const gap = frame.time - (frames[index - 1]?.time ?? frame.time);
    if (gap > frame.interval * 1.5)
      dropped += Math.round(gap / frame.interval) - 1;
  }
  const intervals = frames
    .map((frame) => frame.interval)
    .toSorted((a, b) => a - b);
  const typical = intervals[Math.floor(intervals.length / 2)] ?? fallback;
  return { dropped, hz: Math.round(1000 / typical) };
}

async function droppedAtRest(session: Session, id: string): Promise<Rest> {
  await delay(5000);
  if (platform === "ios") {
    const frames = (await session.controller.drive(
      "frames",
      ["html", "0", "5000"],
      session.target,
    )) as {
      droppedFrames: number;
      frameBudgetMilliseconds: number;
      animationFrameRateMaximum?: number;
    };
    return {
      dropped: frames.droppedFrames,
      hz: Math.round(1000 / frames.frameBudgetMilliseconds),
      ...(frames.animationFrameRateMaximum != null && {
        engineHz: frames.animationFrameRateMaximum,
      }),
    };
  }
  adb("shell", "dumpsys", "gfxinfo", id, "reset");
  await delay(5000);
  return missedVsyncs(adb("shell", "dumpsys", "gfxinfo", id, "framestats"));
}

async function routeChange(session: Session): Promise<Route | null> {
  await evaluate(
    session,
    `(() => { const tasks = globalThis.__verifyTasks = []; new PerformanceObserver((list) => { for (const entry of list.getEntries()) tasks.push(entry.duration); }).observe({ type: "longtask" }); })()`,
  );
  const href = await evaluate(
    session,
    `(() => { const link = [...document.querySelectorAll(${JSON.stringify(options.route)})].find((a) => { const url = new URL(a.href, location.href); return a.getBoundingClientRect().width > 0 && url.origin === location.origin && url.pathname !== location.pathname; }); link?.click(); return link?.getAttribute("href") ?? null; })()`,
  );
  if (typeof href !== "string") return null;
  await delay(2500);
  const tasks = (await evaluate(
    session,
    "globalThis.__verifyTasks",
  )) as Array<number>;
  let total = 0;
  for (const task of tasks) total += task;
  return {
    href,
    total: Math.round(total),
    longest: Math.round(Math.max(0, ...tasks)),
  };
}

async function startHub(
  root: string,
  name: string,
): Promise<{ server: ViteDevServer; port: number; origin: string | null }> {
  process.chdir(root);
  try {
    const server = await createServer({
      root,
      mode: "development",
      server: { host: isPhone ? true : "localhost", port: 0 },
    });
    const origin =
      options.origin ?? nativeApi(server.config.plugins)?.app.origin;
    const url = origin == null ? null : new URL(origin);
    const isLocal =
      url != null &&
      url.port !== "" &&
      ["localhost", "127.0.0.1"].includes(url.hostname);
    if (isLocal && isPhone)
      say(
        `  ${name}'s origin is ${origin}, which the iPhone can't reach; its requests to the origin will fail`,
      );
    await server.listen();
    const bound = server.httpServer?.address();
    if (bound == null || typeof bound !== "object")
      throw new Error("the dev server has no port");
    return {
      server,
      port: bound.port,
      origin: isLocal
        ? `${url.protocol}//${url.hostname}:${bound.port}`
        : (options.origin ?? null),
    };
  } finally {
    process.chdir(repo);
  }
}

async function runChecks(
  name: string,
  session: Session,
  failures: Array<string>,
  hub: string,
  relaunch: () => Promise<Session>,
): Promise<Session> {
  switch (name) {
    case "counter": {
      await checkCounter(session, failures);
      break;
    }
    case "feed": {
      await checkFeed(session, failures);
      break;
    }
    case "todo": {
      return checkTodo(session, failures, relaunch);
    }
    case "corpus": {
      session.controller.close();
      await checkCorpus(hub, failures);
      return attach(hub, name);
    }
    // No default
  }
  return session;
}

function foreignPackages(): Array<string> {
  const roots = [...pin.seen].toSorted(([a], [b]) => a.localeCompare(b));
  const foreign: Array<string> = [];
  for (const [name, root] of roots) {
    say(`  ${name}: ${root}`);
    if (!isInRepo(root))
      foreign.push(`${name} resolved to ${root}, outside ${repo}`);
  }
  return foreign;
}

function installedVersion(root: string, name: string): string | null {
  const manifest = path.join(root, "node_modules", name, "package.json");
  if (existsSync(manifest))
    return (
      (JSON.parse(readFileSync(manifest, "utf8")) as { version?: string })
        .version ?? null
    );
  const parent = path.dirname(root);
  return parent === root ? null : installedVersion(parent, name);
}

function versionParts(version: string): Array<number> {
  return (version.split("-", 1)[0] ?? "")
    .split(".")
    .map((part) => Number(part.replace(/^[v=]/, "")));
}

function isAtLeast(version: Array<number>, floor: Array<number>): boolean {
  for (const [index, part] of floor.entries()) {
    const own = version[index] ?? 0;
    if (own !== part) return own > part;
  }
  return true;
}

function isWithin(version: string, range: string): boolean {
  const own = versionParts(version);
  return range.split("||").some((alternative) => {
    const wanted = alternative.trim();
    const match = /^(\^|~|>=)?(\d+(?:\.\d+){0,2})$/.exec(wanted);
    if (match == null) throw new Error(`can't check the peer range ${range}`);
    const [, operator = "", floorText = ""] = match;
    const floor = versionParts(floorText);
    if (!isAtLeast(own, floor)) return false;
    if (operator === ">=") return true;
    const fixed =
      operator === "~"
        ? 2
        : operator === "^"
          ? Math.max(1, floor.findIndex((part) => part !== 0) + 1)
          : floor.length;
    return floor
      .slice(0, Math.min(fixed, floor.length))
      .every((part, index) => own[index] === part);
  });
}

function messageOf(error: unknown): string {
  const messages: Array<string> = [];
  let current = error;
  while (current != null) {
    messages.push(current instanceof Error ? current.message : String(current));
    current = current instanceof Error ? current.cause : null;
  }
  return messages.join("\n");
}

async function catchingRejections<T>(work: () => Promise<T>): Promise<T> {
  const errors: Array<unknown> = [];
  const onRejection = (reason: unknown): void => {
    errors.push(reason);
  };
  process.on("unhandledRejection", onRejection);
  try {
    let result: { value: T } | null = null;
    try {
      result = { value: await work() };
    } catch (error) {
      errors.push(error);
    }
    if (result == null || errors.length > 0) throw errors[0];
    return result.value;
  } finally {
    process.off("unhandledRejection", onRejection);
  }
}

function rangeProblem(version: string, range: string): string | null {
  try {
    return isWithin(version, range)
      ? null
      : `${version} is outside the supported range ${range}`;
  } catch (error) {
    return messageOf(error);
  }
}

function peerSkew(root: string): Array<string> {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const declared = Object.keys({ ...dependencies, ...devDependencies }).filter(
    (name) => existsSync(path.join(farm, "node_modules", name)),
  );
  const wanted = new Map<string, Array<[string, string]>>();
  for (const name of declared) {
    const { peerDependencies = {} } = JSON.parse(
      readFileSync(
        path.join(farm, "node_modules", name, "package.json"),
        "utf8",
      ),
    ) as { peerDependencies?: Record<string, string> };
    for (const [peer, range] of Object.entries(peerDependencies))
      wanted.set(peer, [...(wanted.get(peer) ?? []), [name, range]]);
  }
  const skew: Array<string> = [];
  const peers = [...wanted].toSorted(([a], [b]) => a.localeCompare(b));
  for (const [peer, wanters] of peers) {
    const version = installedVersion(root, peer);
    const ranges = wanters.map(([name, range]) => `${name} wants ${range}`);
    say(`  ${peer} ${version ?? "not installed"} (${ranges.join(", ")})`);
    if (version == null) continue;
    for (const [name, range] of wanters) {
      const problem = rangeProblem(version, range);
      if (problem != null) skew.push(`${peer} ${problem} for ${name}`);
    }
  }
  return skew;
}

async function verify(app: string): Promise<Report> {
  const root = app.includes("/")
    ? path.resolve(process.env.INIT_CWD ?? process.cwd(), app)
    : path.join(repo, "apps", app);
  const name = path.basename(root);
  const failures: Array<string> = [];
  const report: Report = {
    app: name,
    failures,
    coldStart: null,
    memoryPeak: null,
    rest: null,
    route: null,
  };
  say(`== ${name}`);
  pin.seen.clear();
  failures.push(...peerSkew(root));
  if (failures.length > 0) return report;
  let hubServer: { server: ViteDevServer; port: number; origin: string | null };
  try {
    hubServer = await startHub(root, name);
  } catch (error) {
    failures.push(`the dev server didn't start: ${messageOf(error)}`);
    return report;
  }
  const { server, port, origin } = hubServer;
  let id: string;
  try {
    id = install(await build(root, origin));
  } catch (error) {
    failures.push(
      `build or install failed: ${messageOf(error)
        .split("\n")
        .filter((line) => line.trim() !== "")
        .slice(0, 8)
        .join("\n       ")}`,
      ...foreignPackages(),
    );
    await server.close();
    return report;
  }
  failures.push(...foreignPackages());
  if (failures.length > 0) {
    stopApp(id);
    await server.close();
    return report;
  }
  const hub = withToken(`http://${hostAddress()}:${port}/`);
  let session: Session | null = null;
  try {
    const launched = Date.now();
    const reported = launch(id, hub);
    session = await attach(hub, name);
    const painted = await paintedAt(session);
    report.coldStart =
      reported ?? (painted == null ? null : Math.round(painted - launched));
    report.rest = await droppedAtRest(session, id);

    session = await runChecks(name, session, failures, hub, async () => {
      launch(id, hub);
      await delay(1000);
      return attach(hub, name);
    });
    report.route = await routeChange(session);
    const perf = (await session.controller.drive(
      "perf",
      [],
      session.target,
    )) as { core: { memoryBytes?: number; memoryPeakBytes?: number } | null };
    const logs = (await session.controller.drive(
      "logs",
      ["400"],
      session.target,
    )) as Array<{ level: string; text: string }>;
    const errors = logs.filter((line) => line.level === "error").slice(0, 10);
    for (const entry of errors)
      failures.push(`error log: ${entry.text.slice(0, 200)}`);
    report.memoryPeak =
      perf.core?.memoryPeakBytes ?? perf.core?.memoryBytes ?? null;
    return report;
  } catch (error) {
    failures.push(messageOf(error));
    return report;
  } finally {
    session?.controller.close();
    stopApp(id);
    if (platform === "android") adb("reverse", "--remove", `tcp:${port}`);
    await server.close();
  }
}

function summary(report: Report): Array<string> {
  const start = report.coldStart == null ? "?" : `${report.coldStart} ms`;
  const memory =
    report.memoryPeak == null
      ? "?"
      : `${Math.round(report.memoryPeak / 1_048_576)} MB`;
  const rest =
    report.rest == null
      ? "?"
      : `${report.rest.dropped} at ${report.rest.hz} Hz${report.rest.engineHz == null ? "" : ` (engine frames up to ${report.rest.engineHz} Hz)`}`;
  const route =
    report.route == null
      ? "no link to follow"
      : `${report.route.href}, long tasks ${report.route.total} ms, longest ${report.route.longest} ms`;
  return [
    `${report.failures.length === 0 ? "ok  " : "FAIL"} ${report.app}: cold start ${start}, memory peak ${memory}, dropped frames in 5 s at rest ${rest}, route change ${route}`,
    ...report.failures.map((failure) => `     ${failure}`),
  ];
}

const reports: Array<Report> = [];
const names = picked.length > 0 ? picked : APPS;
for (const name of names) {
  const report = await verify(name);
  for (const line of summary(report)) say(line);
  reports.push(report);
}

say("");
for (const report of reports) for (const line of summary(report)) say(line);
const failed = reports.filter((report) => report.failures.length > 0).length;
say(`${platform}: ${reports.length - failed} of ${reports.length} apps passed`);
process.exit(failed > 0 ? 1 : 0);
