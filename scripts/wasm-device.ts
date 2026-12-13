import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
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
const app = path.join(root, "apps/counter");
const modules = await assemble();

function probe(code: string): string {
  return `Promise.resolve((${code})(${JSON.stringify(modules)})).then((value) => JSON.parse(JSON.stringify(value ?? null, (_, item) => (typeof item === "bigint" ? \`\${item}n\` : item))))`;
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function drive(code: string): unknown {
  const output = execFileSync(
    process.execPath,
    [CLI, "drive", "eval", code, "--on", device ?? "", "--port", String(PORT)],
    { cwd: app, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(output) as unknown;
}

async function startServer(): Promise<ChildProcess> {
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
      reject(
        new Error(`the dev server exited with ${code}:\n${output.join("")}`),
      );
    });
  });
  return child;
}

async function connect(): Promise<string> {
  let last = "";
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      last = String(drive("typeof WebAssembly"));
      if (last === "object") return last;
    } catch (error) {
      last = String(error);
    }
    await delay(1000);
  }
  throw new Error(`WebAssembly never showed up on ${device}: ${last}`);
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
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");
const server = await startServer();
let failures = 0;
try {
  await connect();
  for (const [name, { run, isolation }] of Object.entries(SCENARIOS)) {
    if (!isolation.includes(false)) {
      say(`${name} skipped: devices aren't cross-origin isolated`);
      continue;
    }
    const code = probe(run.toString());
    const expected: unknown = await page.evaluate(code);
    let actual: unknown;
    try {
      actual = drive(code);
    } catch (error) {
      actual = String(error);
    }
    if (isDeepStrictEqual(actual, expected)) {
      say(`${name} ok`);
      continue;
    }
    failures += 1;
    say(`${name} FAILED`);
    say(`  expected ${JSON.stringify(expected)}`);
    say(`  actual   ${JSON.stringify(actual)}`);
  }
} finally {
  server.kill("SIGINT");
  await browser.close();
  if (platform === "ios") simctl(["shutdown", udid ?? ""]);
}
process.exitCode = failures > 0 ? 1 : 0;
