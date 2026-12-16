import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { HeadlessHost } from "@nativium/core/internal/dev";

const scripts = mkdtempSync(path.join(tmpdir(), "nativium-reload-"));

it("ignores rejections from a context that a reload replaced", async () => {
  const script = path.join(scripts, "reload.js");
  writeFileSync(script, "globalThis.pending = Promise.resolve();\n");
  const host = new HeadlessHost("http://localhost:1/", { script });
  const before = process.listeners("unhandledRejection").length;
  await host.start();
  const stale = host.evaluate("pending");
  host.evaluate("__nativium.reload()");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const listeners = process.listeners("unhandledRejection");
  expect(listeners).toHaveLength(before + 1);
  const listener = listeners.at(-1);
  try {
    expect(() =>
      listener?.(new Error("stale"), stale as Promise<unknown>),
    ).not.toThrow();
  } finally {
    host.close();
  }
});

function rejectOutsideHost(isListening: boolean): {
  status: number | null;
  output: string;
} {
  const entry = pathToFileURL(
    path.resolve(import.meta.dirname, "../src/dev/index.ts"),
  ).href;
  const script = path.join(scripts, "outside-rejection.js");
  writeFileSync(script, "");
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { HeadlessHost } = await import(${JSON.stringify(entry)});
if (${isListening}) process.on("unhandledRejection", () => {});
const host = new HeadlessHost("http://localhost:1/", { script: ${JSON.stringify(script)} });
await host.start();
void Promise.reject(new Error("outside"));
await new Promise((resolve) => setTimeout(resolve, 50));
host.close();
console.log("survived");`,
    ],
    { encoding: "utf8", timeout: 60_000 },
  );
  return { status: child.status, output: child.stdout + child.stderr };
}

it("leaves a rejection from outside the host to another listener", () => {
  const { status, output } = rejectOutsideHost(true);
  expect(output).toContain("survived");
  expect(status).toBe(0);
});

it("rethrows a rejection from outside the host when nothing else listens", () => {
  const { status, output } = rejectOutsideHost(false);
  expect(output).not.toContain("survived");
  expect(output).toContain("outside");
  expect(status).not.toBe(0);
});
