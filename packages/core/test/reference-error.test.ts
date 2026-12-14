import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { hasVM, printInVM } from "./fixtures/hermes-vm.ts";

const PROBE = String.raw`(async () => {
const out = [];
function t(name, f) {
  try {
    f();
    out.push(name + ": no error");
  } catch (e) {
    out.push(name + ": " + e.constructor.name + ": " + e.message);
  }
}
t("read", () => notDefinedA);
t("call", () => notDefinedB());
t("typeof", () => typeof notDefinedC);
t("strictWrite", () => { "use strict"; notDefinedE = 1; });
t("compound", () => { notDefinedF += 1; });
t("update", () => { notDefinedG++; });
t("indirectEval", () => (0, eval)("notDefinedH"));
t("functionCtor", () => new Function("return notDefinedI")());
t("deleted", () => { globalThis.gone = 1; delete globalThis.gone; return gone; });
t("unicode", () => ñandú);
return out.join("\n");
})()`;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();

afterAll(async () => {
  await browser.close();
});

it.skipIf(!hasVM)(
  "reports an unresolvable reference in Hermes as Chromium does",
  async () => {
    const expected = await page.evaluate<string>(PROBE);
    for (const level of ["-O0", "-O"])
      expect(await printInVM(PROBE, [level, "-Xmicrotask-queue"])).toBe(
        expected,
      );
  },
);
