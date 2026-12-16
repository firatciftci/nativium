import type { ChildProcess } from "node:child_process";
import { DEV_APP } from "nativium/internal/hosts";
import { sourceStamp } from "nativium/internal/stamp";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { adbPath, emulator } from "./adb.ts";
import { simctl } from "./simctl.ts";

type Release = "dev" | "preview" | "vinext" | "nuxt" | "astro";
type Origin = {
  args: Array<string>;
  ready: RegExp;
  variables: Record<string, string>;
};
type App = { title: string; routes: boolean; port: number; release: Release };
type Server = { processes: Array<ChildProcess>; drive: number };

const root = path.resolve(import.meta.dirname, "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const VITE = path.join(root, "node_modules/vite/bin/vite.js");
const sdk =
  process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
const adb = adbPath();
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const udid = process.env.SN_SIMULATOR_UDID;
const device = process.env.SN_DEVICE;
if (device == null || (serial == null && udid == null))
  throw new Error(
    "run this under heavy.ts with --device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device",
  );
const platform = serial == null ? "ios" : "android";
const logs = path.join(tmpdir(), "nativium-frameworks-device", device);
mkdirSync(logs, { recursive: true });

function counter(title: string, port: number): App {
  return { title, routes: false, port, release: "dev" };
}

const APPS: Record<string, App> = {
  angular: counter("Angular", 5330),
  lit: counter("Lit", 5331),
  preact: counter("Preact", 5332),
  react: counter("React", 5333),
  solid: counter("Solid", 5334),
  svelte: counter("Svelte", 5335),
  vue: counter("Vue", 5336),
  "react-router": {
    title: "React Router",
    routes: true,
    port: 5310,
    release: "dev",
  },
  next: { title: "Next.js", routes: true, port: 5312, release: "vinext" },
  "tanstack-start": {
    title: "TanStack Start",
    routes: true,
    port: 5311,
    release: "preview",
  },
  nuxt: { title: "Nuxt", routes: true, port: 5320, release: "nuxt" },
  sveltekit: {
    title: "SvelteKit",
    routes: true,
    port: 5340,
    release: "preview",
  },
  astro: { title: "Astro", routes: true, port: 5350, release: "astro" },
  "astro-static": {
    title: "Astro",
    routes: true,
    port: 5355,
    release: "astro",
  },
};

function run(command: string, args: Array<string>, cwd = root): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function terminate(id: string): void {
  try {
    simctl(["terminate", udid ?? "", id]);
  } catch {}
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function start(
  name: string,
  args: Array<string>,
  cwd: string,
  ready: RegExp,
  variables: Record<string, string> = {},
): Promise<ChildProcess> {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...variables },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output: Array<string> = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${name} didn't start:\n${output.join("")}`));
    }, 180_000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output.push(String(chunk));
        writeFileSync(path.join(logs, `${name}.log`), output.join(""));
        if (!ready.test(output.join(""))) return;
        clearTimeout(timer);
        resolve(child);
      });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${name} exited with ${code}:\n${output.join("")}`));
    });
  });
}

async function stop(server: Server): Promise<void> {
  for (const child of server.processes) {
    if (child.exitCode != null) continue;
    const exited = new Promise<string>((resolve) => {
      child.once("exit", () => resolve("exited"));
    });
    child.kill("SIGINT");
    const outcome = await Promise.race([exited, delay(10_000, "timeout")]);
    if (outcome === "timeout") child.kill("SIGKILL");
  }
}

function drive(port: number, args: Array<string>): string {
  try {
    return run(process.execPath, [
      CLI,
      "drive",
      ...args,
      "--on",
      device ?? "",
      "--port",
      String(port),
    ]).trim();
  } catch (error) {
    return String(error);
  }
}

const FIND = `((selector) => {
  const search = (root) => {
    const found = root.querySelector(selector);
    if (found != null) return found;
    for (const element of root.querySelectorAll("*")) {
      const inner = element.shadowRoot == null ? null : search(element.shadowRoot);
      if (inner != null) return inner;
    }
    return null;
  };
  return search(document);
})`;

function text(selector: string): string {
  return String.raw`${FIND}(${JSON.stringify(selector)})?.textContent.replaceAll(/\s+/g, " ").trim() ?? null`;
}

async function isShowing(
  port: number,
  code: string,
  expected: string,
): Promise<boolean> {
  let actual = "";
  for (let attempt = 0; attempt < 60; attempt++) {
    actual = drive(port, ["eval", code]).replaceAll('"', "");
    if (actual === expected) return true;
    await delay(1000);
  }
  say(`  ${code}: wanted ${expected}, got ${actual}`);
  return false;
}

async function isWorking(
  app: App,
  port: number,
  label: string,
): Promise<boolean> {
  const steps: Array<() => Promise<boolean>> = [
    async () => isShowing(port, text("h1"), app.title),
    async () =>
      isShowing(
        port,
        'document.querySelectorAll("astro-island[ssr]").length',
        "0",
      ),
    async () => {
      drive(port, ["tap", ".count"]);
      return isShowing(port, text(".count"), "Count: 1");
    },
    ...(app.routes
      ? []
      : [
          async () => {
            drive(port, ["tap", ".count"]);
            return isShowing(port, text(".count"), "Count: 2");
          },
        ]),
    async () =>
      isShowing(port, `${FIND}("ul").querySelectorAll("li").length`, "2"),
    async () => {
      drive(port, ["type", ".name", "Ada"]);
      return isShowing(port, text(".echo"), "Hello, Ada");
    },
    ...(app.routes
      ? [
          async () => {
            drive(port, ["tap", ".about"]);
            return isShowing(port, text(".message"), "From the server");
          },
          async () => {
            drive(port, ["tap", ".home"]);
            return isShowing(port, text("h1"), app.title);
          },
        ]
      : []),
  ];
  let hasPassed = true;
  for (const step of steps) {
    hasPassed = (await step()) && hasPassed;
    if (!hasPassed) break;
  }
  const errors = drive(port, ["logs", "200"])
    .split("\n")
    .filter((line) => /uncaught|exception|fatal|"error"/i.test(line));
  for (const line of errors.slice(0, 5)) say(`  ${line.trim()}`);
  say(`${label} ${hasPassed ? "ok" : "FAILED"}`);
  return hasPassed;
}

async function devServer(
  name: string,
  cwd: string,
  port: number,
  args: Array<string> = [],
): Promise<ChildProcess> {
  const child = await start(
    name,
    [CLI, "dev", ...args, "--port", String(port)],
    cwd,
    /Local:\s+http:\/\/[^\s:]+:\d+\//,
  );
  const output = readFileSync(path.join(logs, `${name}.log`), "utf8");
  if (output.includes(`:${port}/`)) return child;
  await stop({ processes: [child], drive: port });
  throw new Error(
    `${name} couldn't listen on port ${port}; another run in this worktree may hold it`,
  );
}

function originOf(release: Release, port: number, cwd: string): Origin {
  const at = String(port);
  if (release === "preview")
    return {
      args: [VITE, "preview", "--port", at, "--strictPort"],
      ready: /Local:/,
      variables: {},
    };
  if (release === "vinext")
    return {
      args: [
        path.join(cwd, "node_modules/vinext/dist/cli.js"),
        "start",
        "--port",
        at,
      ],
      ready: /running at/,
      variables: {},
    };
  if (release === "astro")
    return {
      args: [
        path.join(cwd, "node_modules/astro/bin/astro.mjs"),
        "preview",
        "--port",
        at,
        "--ignore-lock",
      ],
      ready: /localhost:\d+/,
      variables: {},
    };
  return {
    args: [path.join(cwd, ".output/server/index.mjs")],
    ready: /Listening on/,
    variables: { PORT: at, HOST: "127.0.0.1" },
  };
}

async function releaseServer(
  name: string,
  app: App,
  cwd: string,
): Promise<Server> {
  if (app.release === "dev")
    return {
      processes: [await devServer(`${name}-release`, cwd, app.port)],
      drive: app.port,
    };
  const { args, ready, variables } = originOf(app.release, app.port, cwd);
  const origin = await start(`${name}-origin`, args, cwd, ready, variables);
  const driver = await devServer(`${name}-driver`, cwd, app.port + 1);
  return { processes: [origin, driver], drive: app.port + 1 };
}

function find(folder: string, pattern: RegExp): string {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  for (const entry of entries)
    if (pattern.test(entry.name))
      return path.join(entry.parentPath, entry.name);
  throw new Error(`no ${String(pattern)} in ${folder}`);
}

function launchIos(cwd: string, port: number): () => void {
  const bundle = find(path.join(cwd, "dist/ios"), /\.app$/);
  const id = run("plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    path.join(bundle, "Info.plist"),
  ]).trim();
  simctl(["install", udid ?? "", bundle]);
  simctl([
    "launch",
    "--terminate-running-process",
    udid ?? "",
    id,
    "-nativiumServer",
    `http://localhost:${port}/`,
  ]);
  return () => {
    terminate(id);
    simctl(["uninstall", udid ?? "", id]);
  };
}

function launchAndroid(cwd: string, ports: Array<number>): () => void {
  const apk = find(path.join(cwd, "dist/android"), /\.apk$/);
  const tools = path.join(sdk, "build-tools");
  const latest = readdirSync(tools)
    .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  const id = run(path.join(tools, latest ?? "", "aapt2"), [
    "dump",
    "packagename",
    apk,
  ]).trim();
  const shell = (...args: Array<string>): string =>
    run(adb, ["-s", serial ?? "", ...args]);
  shell("install", "-r", apk);
  for (const port of ports) shell("reverse", `tcp:${port}`, `tcp:${port}`);
  const activity =
    shell("shell", "cmd", "package", "resolve-activity", "--brief", id)
      .trim()
      .split("\n")
      .at(-1) ?? "";
  shell(
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    activity.trim(),
    "--es",
    "nativiumServer",
    `http://localhost:${ports.at(-1)}/`,
  );
  return () => {
    shell("shell", "am", "force-stop", id);
    shell("uninstall", id);
    shell("reverse", "--remove-all");
  };
}

async function isWorkingOffline(
  name: string,
  app: App,
  cwd: string,
): Promise<boolean> {
  const port = app.port + 1;
  const driver: Server = {
    processes: [await devServer(`${name}-offline`, cwd, port)],
    drive: port,
  };
  try {
    const close =
      platform === "ios" ? launchIos(cwd, port) : launchAndroid(cwd, [port]);
    try {
      const hasPassed =
        (await isShowing(port, text("h1"), app.title)) &&
        (await isShowing(
          port,
          `${FIND}("ul").querySelectorAll("li").length`,
          "2",
        ));
      say(`${name} release without its origin ${hasPassed ? "ok" : "FAILED"}`);
      return hasPassed;
    } finally {
      close();
    }
  } finally {
    await stop(driver);
  }
}

async function runApp(name: string, app: App): Promise<Array<boolean>> {
  const cwd = path.join(root, "frameworks", name);
  say(`== ${name}`);
  const results: Array<boolean> = [];
  try {
    if (app.release === "preview" || app.release === "vinext")
      run(process.execPath, [VITE, "build"], cwd);
    run(
      process.execPath,
      [
        CLI,
        "build",
        platform,
        ...(platform === "ios" ? ["--simulator"] : []),
        "--driver",
      ],
      cwd,
    );
  } catch (error) {
    say(`${name} build FAILED\n${String(error).slice(-2000)}`);
    return [false];
  }
  const dev: Server = {
    processes: [
      await devServer(`${name}-dev`, cwd, app.port, [
        platform,
        "--on",
        device ?? "",
      ]),
    ],
    drive: app.port,
  };
  try {
    results.push(await isWorking(app, app.port, `${name} dev`));
  } finally {
    await stop(dev);
  }
  if (platform === "ios") terminate(DEV_APP);
  else run(adb, ["-s", serial ?? "", "shell", "am", "force-stop", DEV_APP]);
  if (app.routes) results.push(await isWorkingOffline(name, app, cwd));
  const release = await releaseServer(name, app, cwd);
  try {
    const close =
      platform === "ios"
        ? launchIos(cwd, release.drive)
        : launchAndroid(cwd, [...new Set([app.port, release.drive])]);
    try {
      results.push(await isWorking(app, release.drive, `${name} release`));
    } finally {
      close();
    }
  } finally {
    await stop(release);
  }
  return results;
}

const names = process.argv.slice(2);
const unknown = names.filter((name) => APPS[name] == null);
if (unknown.length > 0)
  throw new Error(
    `${unknown.join(", ")} isn't in frameworks/; use ${Object.keys(APPS).join(", ")}`,
  );
function installedDevStamp(): string {
  try {
    if (platform === "ios") {
      const container = simctl([
        "get_app_container",
        udid ?? "",
        DEV_APP,
        "app",
      ]).trim();
      return run("plutil", [
        "-extract",
        "nativiumSourceStamp",
        "raw",
        path.join(container, "Info.plist"),
      ]).trim();
    }
    const dump = run(adb, [
      "-s",
      serial ?? "",
      "shell",
      "dumpsys",
      "package",
      DEV_APP,
    ]);
    return /versionName=(\S+)/.exec(dump)?.[1] ?? "";
  } catch {
    return "";
  }
}

if (process.env.DEVAPP === "1" || installedDevStamp() !== sourceStamp(platform))
  run(process.execPath, [
    path.join(root, "scripts", `build-dev-${platform}.ts`),
    "--device",
    device,
  ]);
let failures = 0;
try {
  const chosen = names.length > 0 ? names : Object.keys(APPS);
  for (const name of chosen) {
    const app = APPS[name];
    if (app == null) continue;
    const results = await runApp(name, app);
    failures += results.filter((result) => !result).length;
  }
} finally {
  if (platform === "ios") simctl(["shutdown", udid ?? ""]);
}
process.exitCode = failures > 0 ? 1 : 0;
