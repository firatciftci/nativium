import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { classify } from "./device-run.ts";

const root = mkdtempSync(path.join(os.tmpdir(), "wasm-files-"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  rmSync(root, { recursive: true, force: true });
});

async function checkout(files: number) {
  if (files > 0) mkdirSync(path.join(root, "wasm/jsapi"), { recursive: true });
  for (let index = 0; index < files; index++)
    writeFileSync(path.join(root, `wasm/jsapi/${index}.any.js`), "");
  vi.stubEnv("SN_WPT", root);
  vi.resetModules();
  return import("./wasm-files.ts");
}

it("passes when all 64 files ran and match", async () => {
  const { judgeWasmFiles, wasmFiles } = await checkout(64);
  expect(judgeWasmFiles(wasmFiles(), [])).toEqual({
    failures: 0,
    lines: ["wpt 64/64 match Chromium, 64 of 64 files ran"],
  });
  expect(judgeWasmFiles(wasmFiles(), ["0.any.js: x"]).failures).toBe(1);
});

it("fails when one file is missing, and says how many ran", async () => {
  const { judgeWasmFiles, wasmFiles } = await checkout(63);
  expect(judgeWasmFiles(wasmFiles(), [])).toEqual({
    failures: 1,
    lines: ["wpt 63/64 match Chromium, 63 of 64 files ran FAILED"],
  });
});

it("is an infrastructure result without the checkout, never a pass or a failure", async () => {
  const { wasmFiles } = await checkout(0);
  let said = "";
  try {
    wasmFiles();
  } catch (error) {
    said = String(error);
  }
  expect(said).toContain(`InfraError: no WPT checkout in ${root}`);
  expect(classify(1, said, false).result).toBe("infra");
  expect(classify(1, said, true).result).toBe("infra");
});
