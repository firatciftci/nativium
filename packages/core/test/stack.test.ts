import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";

const run = promisify(execFile);
const keyFile = fileURLToPath(
  new URL("../../cli/hermesc/KEY", import.meta.url),
);
const key = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
const vm = path.join(
  homedir(),
  ".cache/nativium/hermes",
  key,
  "macos/bin/hermes",
);
const hasVM = key !== "" && process.platform === "darwin" && existsSync(vm);

const PROBE = String.raw`(() => {
  const out = [];
  const frames = (stack) => {
    const kept = [];
    for (const line of stack.split("\n").slice(1)) {
      if (line.includes("at caller")) break;
      kept.push(line.includes("(<anonymous>)") ? line.trim() : "user");
    }
    return kept.join(" | ");
  };
  const cases = {
    forEach: () => { let s; [1].forEach(() => { s = new Error().stack; }); return s; },
    sort: () => { let s; [2, 1].sort((a, b) => { s = new Error().stack; return a - b; }); return s; },
    arrayFrom: () => Array.from([1], () => new Error().stack)[0],
    jsonParse: () => { let s; JSON.parse("[1]", (k, v) => { s = new Error().stack; return v; }); return s; },
    replace: () => { let s; "abc".replace("b", () => { s = new Error().stack; return ""; }); return s; },
    mapForEach: () => { let s; new Map([[1, 1]]).forEach(() => { s = new Error().stack; }); return s; },
    typed: () => { let s; new Uint8Array(1).forEach(() => { s = new Error().stack; }); return s; },
    arrayLike: () => { let s; Array.prototype.forEach.call({ length: 1, 0: 1 }, () => { s = new Error().stack; }); return s; },
    subclass: () => { class MyArr extends Array {} let s; MyArr.from([1]).forEach(() => { s = new Error().stack; }); return s; },
    promise: () => { let s; new Promise(() => { s = new Error().stack; }); return s; },
    call: () => { let s; (function f() { s = new Error().stack; }).call(null); return s; },
    apply: () => { let s; (function f() { s = new Error().stack; }).apply(null, []); return s; },
    reflectApply: () => { let s; Reflect.apply(function f() { s = new Error().stack; }, null, []); return s; },
    stringFn: () => { let s; String({ toString() { s = new Error().stack; return ""; } }); return s; },
    objectKeys: () => { let s; Object.keys(new Proxy({}, { ownKeys() { s = new Error().stack; return []; } })); return s; },
    thrown: () => { try { JSON.parse("{"); } catch (error) { return error.stack; } },
    captured: () => { const target = {}; [1].forEach(() => Error.captureStackTrace(target)); return target.stack; },
  };
  for (const [name, test] of Object.entries(cases))
    out.push(name + ": " + frames(String((function caller() { return test(); })())));
  return out.join("\n");
})()`;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();

afterAll(async () => {
  await browser.close();
});

it.skipIf(!hasVM)(
  "shows built-in frames in Hermes stacks as Chromium does",
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "nativium-stack-"));
    const file = path.join(dir, "probe.js");
    writeFileSync(file, `print(${PROBE});\n`);
    const { stdout } = await run(vm, ["-O0", file]);
    expect(stdout.trim()).toBe(await page.evaluate<string>(PROBE));
  },
);
