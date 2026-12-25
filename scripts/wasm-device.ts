import type { Page } from "playwright-core";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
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
import { devAppId } from "#cli/build";
import {
  TYPES,
  webFiles,
  webPage,
} from "#core-test/fixtures/wasm-packages/web";
import { assemble, SCENARIOS } from "#core-test/fixtures/wasm-probes";
import { wptBundle, wptDifferences } from "#core-test/wasm-wpt";
import { withToken } from "#core/dev/token";
import type { Dev } from "./device.ts";
import { adb as runAdb } from "./adb.ts";
import { isWrapped } from "./device-plants.ts";
import { isEventually, listen, startDev, target } from "./device.ts";
import { buildRelease } from "./release-build.ts";
import { simctl } from "./simctl.ts";
import { judgeWasmFiles, wasmFiles } from "./wasm-files.ts";

const { platform, name: device, udid = "", serial = "" } = target();
const root = path.resolve(import.meta.dirname, "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const KNOWN_IOS_RUNTIME = new Set(["atomics", "threads"]);
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "wasm";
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

async function drive(dev: Dev, code: string): Promise<unknown> {
  return dev.drive("eval", [code]);
}

async function start(app: string, isLaunched = true): Promise<Dev> {
  return startDev(app, {
    ...(isLaunched && { launch: [platform], on: device }),
  });
}

async function connect(dev: Dev, isIsolated: boolean): Promise<void> {
  let last = "";
  const isReady = async (): Promise<boolean> => {
    try {
      last = String(
        await drive(dev, "[typeof WebAssembly, crossOriginIsolated]"),
      );
    } catch (error) {
      last = String(error);
      throw error;
    }
    return last === `object,${isIsolated}`;
  };
  if (!(await isEventually(isReady, 90_000)))
    throw new Error(
      `WebAssembly${isIsolated ? " with cross-origin isolation" : ""} never showed up on ${device}: ${last}`,
    );
}

const browser = await chromium.launch({ channel: "chromium" });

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
  const dev = await start(app);
  try {
    await connect(dev, isIsolated);
    for (const [name, { run, isolation }] of Object.entries(SCENARIOS)) {
      if (!isolation.includes(isIsolated)) continue;
      const label = isIsolated ? `${name} (isolated)` : name;
      const code = probe(run.toString());
      const expected: unknown = await page.evaluate(code);
      let actual: unknown;
      try {
        actual = await drive(dev, code);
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
    if (!isIsolated) failures += await wpt(dev, page);
  } finally {
    await dev.close();
    await page.close();
  }
  return failures;
}

async function wpt(dev: Dev, page: Page): Promise<number> {
  const cases = wasmFiles();
  const mismatches: Array<string> = [];
  for (const name of cases) {
    const bundle = wptBundle(name);
    const expected = await page.evaluate<WptResult>(bundle);
    let differences: Array<string>;
    try {
      differences = wptDifferences(
        (await drive(dev, settled(bundle))) as WptResult,
        expected,
      );
    } catch (error) {
      differences = [String(error).slice(0, 300)];
    }
    if (differences.length > 0)
      mismatches.push(`${name}: ${differences.slice(0, 3).join("; ")}`);
  }
  const { failures, lines } = judgeWasmFiles(cases, mismatches);
  for (const line of lines) say(line);
  return failures;
}

async function packages(label: string, dev: Dev): Promise<number> {
  let failures = 0;
  const page = await webPage(browser);
  try {
    await connect(dev, true);
    const names = await page.evaluate(
      () => Reflect.get(globalThis, "wasmPackageNames") as Array<string>,
    );
    const [planted] = names;
    if (isControl && label === "" && planted != null)
      await drive(
        dev,
        `(() => { const real = globalThis.wasmPackages; globalThis.wasmPackages = async (name) => name === ${JSON.stringify(planted)} ? { planted: await real(name) } : real(name); return true; })()`,
      );
    for (const name of names) {
      const code = settled(`globalThis.wasmPackages(${JSON.stringify(name)})`);
      const expected: unknown = await page.evaluate(code);
      const started = Date.now();
      let actual: unknown;
      try {
        actual = await drive(dev, code);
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
      if (
        isControl &&
        label === "" &&
        name === planted &&
        isWrapped(actual, expected)
      )
        say(`control detected: ${name}'s export returned a wrong value`);
      say(`${label}${name} FAILED (${took})`);
      say(`  expected ${JSON.stringify(expected)}`);
      say(`  actual   ${JSON.stringify(actual)}`);
    }
    say(
      `${label}benchmark, printed and not checked: ${JSON.stringify(await drive(dev, settled("globalThis.wasmBench()")))}`,
    );
  } finally {
    await dev.close();
    await page.close();
  }
  return failures;
}

async function releaseApp(): Promise<string> {
  const dist = path.join(FIXTURE, "dist/ios");
  await buildRelease(
    dist,
    () => {
      execFileSync(
        process.execPath,
        [CLI, "build", "ios", "--simulator", "--driver"],
        { cwd: FIXTURE, stdio: "inherit" },
      );
    },
    say,
  );
  const entries = readdirSync(dist, { recursive: true, withFileTypes: true });
  const app = entries.find((entry) => entry.name.endsWith(".app"));
  if (app == null) throw new Error(`no .app in ${dist}`);
  return path.join(app.parentPath, app.name);
}

async function release(): Promise<number> {
  const bundle = await releaseApp();
  const id = execFileSync(
    "plutil",
    ["-extract", "CFBundleIdentifier", "raw", path.join(bundle, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
  try {
    simctl(["terminate", udid, devAppId(FIXTURE, "ios")]);
  } catch {}
  simctl(["install", udid, bundle]);
  const dev = await start(FIXTURE, false);
  simctl([
    "launch",
    "--terminate-running-process",
    udid,
    id,
    "-nativiumServer",
    withToken(dev.url),
  ]);
  try {
    return await packages("release ", dev);
  } finally {
    simctl(["terminate", udid, id]);
    simctl(["uninstall", udid, id]);
  }
}

function adb(...args: Array<string>): string {
  return runAdb(serial, args);
}

async function releaseAndroid(): Promise<number> {
  const dist = path.join(FIXTURE, "dist/android");
  await buildRelease(
    dist,
    () => {
      execFileSync(
        process.execPath,
        [CLI, "build", "android", "--debug-key", "--driver"],
        { cwd: FIXTURE, stdio: "inherit" },
      );
    },
    say,
  );
  const apk = readdirSync(dist).find((name) => name.endsWith(".apk"));
  if (apk == null) throw new Error(`no .apk in ${dist}`);
  const gradle = readFileSync(
    path.join(FIXTURE, ".nativium/android/app/build.gradle.kts"),
    "utf8",
  );
  const id = /applicationId = "([^"]+)"/.exec(gradle)?.[1];
  if (id == null) throw new Error("no applicationId in the generated project");
  adb("shell", "am", "force-stop", devAppId(FIXTURE, "android"));
  adb("install", "-r", path.join(dist, apk));
  const dev = await start(FIXTURE, false);
  const launch = (server: Dev): string => {
    adb("reverse", `tcp:${server.port}`, `tcp:${server.port}`);
    return adb(
      "shell",
      "am",
      "start",
      "-S",
      "-n",
      `${id}/dev.nativium.NativiumActivity`,
      "--es",
      "nativiumServer",
      withToken(server.url),
      "--es",
      "nativiumDevice",
      device,
    );
  };
  launch(dev);
  try {
    const failures = await packages("release ", dev);
    const again = await start(FIXTURE, false);
    launch(again);
    return failures + (await packages("release cached ", again));
  } finally {
    adb("shell", "am", "force-stop", id);
    adb("uninstall", id);
  }
}

async function webBench(
  open: (url: string, port: number) => void,
): Promise<string> {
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
  const port = await listen(server);
  try {
    open(`http://localhost:${port}/?bench`, port);
    const timeout = async (): Promise<string> => {
      await delay(300_000, undefined, { ref: false });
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
      `Safari benchmark, printed and not checked: ${await webBench((url) => simctl(["openurl", udid, url]))}`,
    );
  } finally {
    try {
      simctl(["terminate", udid, "com.apple.mobilesafari"]);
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
  const reversed = new Set<number>();
  try {
    const open = (url: string, port: number): void => {
      adb("reverse", `tcp:${port}`, `tcp:${port}`);
      reversed.add(port);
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
    say(`Chrome benchmark, printed and not checked: ${await webBench(open)}`);
  } finally {
    adb("shell", "am", "force-stop", chrome);
    adb("shell", "am", "clear-debug-app");
    adb("shell", "rm", "-f", flags);
    for (const port of reversed) adb("reverse", "--remove", `tcp:${port}`);
  }
}

function clearCodeCache(): void {
  if (platform === "android") {
    adb(
      "shell",
      "run-as",
      devAppId(FIXTURE, "android"),
      "rm",
      "-rf",
      "cache/nativium-units/wasm",
    );
    return;
  }
  const data = simctl([
    "get_app_container",
    udid,
    devAppId(FIXTURE, "ios"),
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
    (await packages("", await start(FIXTURE))) +
    (platform === "ios" ? await release() : await releaseAndroid());
  if (platform === "ios") await safari();
  else if (serial === "emulator-5584") await chrome();
  process.exitCode = failures > 0 ? 1 : 0;
} finally {
  rmSync(isolated, { recursive: true, force: true });
  await browser.close();
  if (platform === "ios") simctl(["shutdown", udid]);
}
