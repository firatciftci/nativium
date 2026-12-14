import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import { webPage } from "#core-test/fixtures/wasm-packages/web";
import { assemble, SCENARIOS } from "#core-test/fixtures/wasm-probes";
import { simctl } from "./simctl.ts";

const device = process.env.SN_DEVICE;
const serial = process.env.ANDROID_SERIAL;
const udid = process.env.SN_SIMULATOR_UDID;
if (device == null || (serial == null && udid == null))
  throw new Error(
    "run this under heavy.ts with --device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device",
  );
const platform = serial == null ? "ios" : "android";
const root = path.resolve(import.meta.dirname, "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const PORT = 5397;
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

async function startServer(app: string): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [CLI, "dev", platform, "--on", device ?? "", "--port", String(PORT)],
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
      failures += 1;
      say(`${label} FAILED`);
      say(`  expected ${JSON.stringify(expected)}`);
      say(`  actual   ${JSON.stringify(actual)}`);
    }
  } finally {
    if (server.exitCode == null) {
      server.kill("SIGINT");
      await new Promise((resolve) => server.once("exit", resolve));
    }
    await page.close();
  }
  return failures;
}

async function packages(): Promise<number> {
  let failures = 0;
  const app = path.join(root, "packages/core/test/fixtures/wasm-packages");
  const page = await webPage(browser);
  const server = await startServer(app);
  try {
    await connect(app, false, server);
    const names = await page.evaluate(
      () => Reflect.get(globalThis, "wasmPackageNames") as Array<string>,
    );
    for (const name of names) {
      const code = settled(`globalThis.wasmPackages(${JSON.stringify(name)})`);
      const expected: unknown = await page.evaluate(code);
      const started = Date.now();
      let actual: unknown;
      try {
        actual = drive(app, code);
      } catch (error) {
        actual = String(error);
      }
      const took = `${Date.now() - started} ms`;
      if (isDeepStrictEqual(actual, expected)) {
        say(`${name} ok (${took})`);
        continue;
      }
      failures += 1;
      say(`${name} FAILED (${took})`);
      say(`  expected ${JSON.stringify(expected)}`);
      say(`  actual   ${JSON.stringify(actual)}`);
    }
  } finally {
    if (server.exitCode == null) {
      server.kill("SIGINT");
      await new Promise((resolve) => server.once("exit", resolve));
    }
    await page.close();
  }
  return failures;
}

const isolated = isolatedApp();
try {
  const failures =
    (await pass(path.join(root, "apps/counter"), false)) +
    (await pass(isolated, true)) +
    (await packages());
  process.exitCode = failures > 0 ? 1 : 0;
} finally {
  rmSync(isolated, { recursive: true, force: true });
  await browser.close();
  if (platform === "ios") simctl(["shutdown", udid ?? ""]);
}
