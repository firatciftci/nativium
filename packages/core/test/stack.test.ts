import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { hasVM, printInVM } from "./fixtures/hermes-vm.ts";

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
    expect(await printInVM(PROBE, ["-O0", "-Xmicrotask-queue"])).toBe(
      await page.evaluate<string>(PROBE),
    );
  },
);
