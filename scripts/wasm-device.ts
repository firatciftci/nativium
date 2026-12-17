import type { ChildProcess } from "node:child_process";
import type { Page } from "playwright-core";
import { DEV_APP } from "nativium/internal/hosts";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import type { WptResult } from "#core-test/wasm-wpt";
import {
  TYPES,
  webFiles,
  webPage,
} from "#core-test/fixtures/wasm-packages/web";
import { assemble, SCENARIOS } from "#core-test/fixtures/wasm-probes";
import {
  hasWpt,
  wptBundle,
  wptCases,
  wptDifferences,
} from "#core-test/wasm-wpt";
import { adbPath, emulator } from "./adb.ts";
import { simctl } from "./simctl.ts";

const device = process.env.SN_DEVICE;
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const udid = process.env.SN_SIMULATOR_UDID;
if (device == null || (serial == null && udid == null))
  throw new Error(
    "run this under heavy.ts with --device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device",
  );
const platform = serial == null ? "ios" : "android";
const root = path.resolve(import.meta.dirname, "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const PORT = 5397;
const KNOWN_IOS_RUNTIME = new Set(["atomics", "threads"]);
const FIXTURE = path.join(root, "packages/core/test/fixtures/wasm-packages");
const modules = await assemble();
const HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

function isolatedApp(): string {
  const app = mkdtempSync(
    path.join(root, "packages/core/test/fixtures/.dev-isolated-"),
  );
  writeFileSync(path.join(app, "main.ts"), "");
  writeFileSync(
    path.join(app, "package.json"),
    JSON.stringify({ name: "isolated", private: true, type: "module" }),
  );
  writeFileSync(
    path.join(app, "vite.config.ts"),
    `import { nativium } from "@nativium/vite";\n\nexport default {\n  plugins: [nativium({ entry: "/main.ts" })],\n  server: { headers: ${JSON.stringify(HEADERS)} },\n};\n`,
  );
  return app;
}

function probe(code: string): string {
  return `Promise.resolve((${code})(${JSON.stringify(modules)})).then((value) => JSON.parse(JSON.stringify(value ?? null, (_, item) => (typeof item === "bigint" ? \`\${item}n\` : item))))`;
}

function settled(code: string): string {
  return `Promise.resolve(${code}).then((value) => JSON.parse(JSON.stringify(value ?? null)))`;
}

function isKnownDifference(name: string, actual: unknown): boolean {
  return (
    platform === "ios" &&
    KNOWN_IOS_RUNTIME.has(name) &&
    String(actual).includes(
      "WebAssembly.Module(): threads must be enabled for shared memories",
    )
  );
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function drive(app: string, code: string): unknown {
  const output = execFileSync(
    process.execPath,
    [CLI, "drive", "eval", code, "--on", device ?? "", "--port", String(PORT)],
    { cwd: app, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(output) as unknown;
}

async function startServer(
  app: string,
  args = [platform, "--on", device ?? ""],
): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [CLI, "dev", ...args, "--port", String(PORT)],
    { cwd: app, stdio: ["ignore", "pipe", "pipe"] },
  );
  const output: Array<string> = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the dev server didn't start:\n${output.join("")}`));
    }, 180_000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output.push(String(chunk));
        if (!output.join("").includes("Local:")) return;
        if (!output.join("").includes(`:${PORT}/`)) {
          reject(new Error(`the dev server couldn't listen on ${PORT}`));
          return;
        }
        clearTimeout(timer);
        resolve();
      });
    child.on("exit", (code) => {
      clearTimeout(timer);
      const error = `the dev server exited with ${code}:\n${output.join("")}`;
      reject(new Error(error));
      if (code !== 0 && code != null) say(error);
    });
  });
  return child;
}

async function connect(
  app: string,
  isIsolated: boolean,
  server: ChildProcess,
): Promise<void> {
  let last = "";
  for (let attempt = 0; attempt < 90; attempt++) {
    if (server.exitCode != null)
      throw new Error(`the dev server exited with ${server.exitCode}`);
    try {
      last = String(drive(app, "[typeof WebAssembly, crossOriginIsolated]"));
      if (last === `object,${isIsolated}`) return;
    } catch (error) {
      last = String(error);
    }
    await delay(1000);
  }
  throw new Error(
    `WebAssembly${isIsolated ? " with cross-origin isolation" : ""} never showed up on ${device}: ${last}`,
  );
}

if (process.env.DEVAPP === "1")
  execFileSync(
    process.execPath,
    [
      path.join(root, "scripts", `build-dev-${platform}.ts`),
      "--device",
      device,
    ],
    { cwd: root, stdio: "inherit" },
  );
const browser = await chromium.launch();

async function pass(app: string, isIsolated: boolean): Promise<number> {
  let failures = 0;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("http://localhost/", async (route) =>
    route.fulfill({
      body: "<!doctype html><html><body></body></html>",
      contentType: "text/html",
      ...(isIsolated && { headers: HEADERS }),
    }),
  );
  await page.goto("http://localhost/");
  const server = await startServer(app);
  try {
    await connect(app, isIsolated, server);
    for (const [name, { run, isolation }] of Object.entries(SCENARIOS)) {
      if (!isolation.includes(isIsolated)) continue;
      const label = isIsolated ? `${name} (isolated)` : name;
      const code = probe(run.toString());
      const expected: unknown = await page.evaluate(code);
      let actual: unknown;
      try {
        actual = drive(app, code);
      } catch (error) {
        actual = String(error);
      }
      if (isDeepStrictEqual(actual, expected)) {
        say(`${label} ok`);
        continue;
      }
      if (isKnownDifference(name, actual)) {
        say(`${label} known difference (compiled at run time)`);
        continue;
      }
      failures += 1;
      say(`${label} FAILED`);
      say(`  expected ${JSON.stringify(expected)}`);
      say(`  actual   ${JSON.stringify(actual)}`);
    }
    if (!isIsolated) failures += await wpt(app, page);
  } finally {
    await stop(server);
    await page.close();
  }
  return failures;
}

async function wpt(app: string, page: Page): Promise<number> {
  if (!hasWpt()) {
    say("wpt skipped: set SN_WPT after pnpm wasm:wpt");
    return 0;
  }
  const cases = wptCases();
  const mismatches: Array<string> = [];
  for (const name of cases) {
    const bundle = wptBundle(name);
    const expected = await page.evaluate<WptResult>(bundle);
    let differences: Array<string>;
    try {
      differences = wptDifferences(
        drive(app, settled(bundle)) as WptResult,
        expected,
      );
    } catch (error) {
      differences = [String(error).slice(0, 300)];
    }
    if (differences.length > 0)
      mismatches.push(`${name}: ${differences.slice(0, 3).join("; ")}`);
  }
  say(`wpt ${cases.length - mismatches.length}/${cases.length} match Chromium`);
  for (const line of mismatches) say(`  ${line}`);
  return mismatches.length;
}

async function stop(server: ChildProcess): Promise<void> {
  if (server.exitCode != null) return;
  server.kill("SIGINT");
  await new Promise((resolve) => server.once("exit", resolve));
}

async function packages(label: string, server: ChildProcess): Promise<number> {
  let failures = 0;
  const page = await webPage(browser);
  try {
    await connect(FIXTURE, true, server);
    const names = await page.evaluate(
      () => Reflect.get(globalThis, "wasmPackageNames") as Array<string>,
    );
    for (const name of names) {
      const code = settled(`globalThis.wasmPackages(${JSON.stringify(name)})`);
      const expected: unknown = await page.evaluate(code);
      const started = Date.now();
      let actual: unknown;
      try {
        actual = drive(FIXTURE, code);
      } catch (error) {
        actual = String(error);
      }
      const took = `${Date.now() - started} ms`;
      if (isDeepStrictEqual(actual, expected)) {
        say(`${label}${name} ok (${took})`);
        continue;
      }
      if (label === "" && isKnownDifference(name, actual)) {
        say(`${name} known difference (compiled at run time)`);
        continue;
      }
      failures += 1;
      say(`${label}${name} FAILED (${took})`);
      say(`  expected ${JSON.stringify(expected)}`);
      say(`  actual   ${JSON.stringify(actual)}`);
    }
    say(
      `${label}bench ${JSON.stringify(drive(FIXTURE, settled("globalThis.wasmBench()")))}`,
    );
  } finally {
    await stop(server);
    await page.close();
  }
  return failures;
}

function releaseApp(): string {
  const dist = path.join(FIXTURE, "dist/ios");
  if (!existsSync(dist))
    execFileSync(
      process.execPath,
      [CLI, "build", "ios", "--simulator", "--driver"],
      { cwd: FIXTURE, stdio: "inherit" },
    );
  const entries = readdirSync(dist, { recursive: true, withFileTypes: true });
  const app = entries.find((entry) => entry.name.endsWith(".app"));
  if (app == null) throw new Error(`no .app in ${dist}`);
  return path.join(app.parentPath, app.name);
}

async function release(): Promise<number> {
  const bundle = releaseApp();
  const id = execFileSync(
    "plutil",
    ["-extract", "CFBundleIdentifier", "raw", path.join(bundle, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
  try {
    simctl(["terminate", udid ?? "", DEV_APP]);
  } catch {}
  simctl(["install", udid ?? "", bundle]);
  const server = await startServer(FIXTURE, []);
  simctl([
    "launch",
    "--terminate-running-process",
    udid ?? "",
    id,
    "-nativiumServer",
    `http://localhost:${PORT}/`,
  ]);
  try {
    return await packages("release ", server);
  } finally {
    simctl(["terminate", udid ?? "", id]);
    simctl(["uninstall", udid ?? "", id]);
  }
}

function adb(...args: Array<string>): string {
  return execFileSync(adbPath(), ["-s", serial ?? "", ...args], {
    encoding: "utf8",
  });
}

async function releaseAndroid(): Promise<number> {
  const dist = path.join(FIXTURE, "dist/android");
  if (!existsSync(dist))
    execFileSync(process.execPath, [CLI, "build", "android", "--driver"], {
      cwd: FIXTURE,
      stdio: "inherit",
    });
  const apk = readdirSync(dist).find((name) => name.endsWith(".apk"));
  if (apk == null) throw new Error(`no .apk in ${dist}`);
  const gradle = readFileSync(
    path.join(FIXTURE, ".nativium/android/app/build.gradle.kts"),
    "utf8",
  );
  const id = /applicationId = "([^"]+)"/.exec(gradle)?.[1];
  if (id == null) throw new Error("no applicationId in the generated project");
  adb("shell", "am", "force-stop", DEV_APP);
  adb("install", "-r", path.join(dist, apk));
  const server = await startServer(FIXTURE, []);
  adb("reverse", `tcp:${PORT}`, `tcp:${PORT}`);
  const launch = (): string =>
    adb(
      "shell",
      "am",
      "start",
      "-S",
      "-n",
      `${id}/dev.nativium.NativiumActivity`,
      "--es",
      "nativiumServer",
      `http://localhost:${PORT}/`,
      "--es",
      "nativiumDevice",
      device ?? "",
    );
  launch();
  try {
    const failures = await packages("release ", server);
    const again = await startServer(FIXTURE, []);
    launch();
    return failures + (await packages("release cached ", again));
  } finally {
    adb("shell", "am", "force-stop", id);
    adb("uninstall", id);
  }
}

async function webBench(open: (url: string) => void): Promise<string> {
  const files = await webFiles();
  const { promise: result, resolve: report } = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "POST") {
      const chunks: Array<Uint8Array> = [];
      request.on("data", (chunk: Uint8Array) => {
        chunks.push(chunk);
      });
      request.on("end", () => {
        report(Buffer.concat(chunks).toString());
        response.end();
      });
      return;
    }
    const name = pathname === "/" ? "/index.html" : pathname;
    const body = files.get(name);
    response.writeHead(body == null ? 404 : 200, {
      "Content-Type": TYPES[path.extname(name)] ?? "application/octet-stream",
    });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(PORT + 2, resolve));
  try {
    open(`http://localhost:${PORT + 2}/?bench`);
    const timeout = async (): Promise<string> => {
      await delay(300_000);
      return "timed out";
    };
    return await Promise.race([result, timeout()]);
  } finally {
    server.close();
  }
}

async function safari(): Promise<void> {
  try {
    say(
      `safari bench ${await webBench((url) => simctl(["openurl", udid ?? "", url]))}`,
    );
  } finally {
    try {
      simctl(["terminate", udid ?? "", "com.apple.mobilesafari"]);
    } catch {}
  }
}

async function chrome(): Promise<void> {
  const flags = "/data/local/tmp/chrome-command-line";
  const chrome = "com.android.chrome";
  adb(
    "shell",
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${flags}`,
  );
  adb("shell", "am", "set-debug-app", "--persistent", chrome);
  adb("reverse", `tcp:${PORT + 2}`, `tcp:${PORT + 2}`);
  try {
    const open = (url: string): void => {
      adb("shell", "am", "force-stop", chrome);
      adb(
        "shell",
        "am",
        "start",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        url,
        chrome,
      );
    };
    say(`chrome bench ${await webBench(open)}`);
  } finally {
    adb("shell", "am", "force-stop", chrome);
    adb("shell", "am", "clear-debug-app");
    adb("shell", "rm", "-f", flags);
    adb("reverse", "--remove", `tcp:${PORT + 2}`);
  }
}

function clearCodeCache(): void {
  if (platform === "android") {
    adb("shell", "run-as", DEV_APP, "rm", "-rf", "cache/nativium-units/wasm");
    return;
  }
  const data = simctl([
    "get_app_container",
    udid ?? "",
    DEV_APP,
    "data",
  ]).trim();
  rmSync(path.join(data, "Library/Caches/nativium-units"), {
    recursive: true,
    force: true,
  });
}

const isolated = isolatedApp();
try {
  let failures =
    (await pass(path.join(root, "apps/counter"), false)) +
    (await pass(isolated, true));
  clearCodeCache();
  failures +=
    (await packages("", await startServer(FIXTURE))) +
    (platform === "ios" ? await release() : await releaseAndroid());
  if (platform === "ios") await safari();
  else if (serial === "emulator-5584") await chrome();
  process.exitCode = failures > 0 ? 1 : 0;
} finally {
  rmSync(isolated, { recursive: true, force: true });
  await browser.close();
  if (platform === "ios") simctl(["shutdown", udid ?? ""]);
}
