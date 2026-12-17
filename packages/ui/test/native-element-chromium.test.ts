import { nativium } from "@nativium/vite";
import { afterAll, expect, it } from "vitest";
import { webPage } from "./web.ts";

const { browser, page } = await webPage("../test/fixtures/probe.ts", [
  nativium(),
]);

afterAll(async () => {
  await browser.close();
});

it("builds the skeleton on the web and keeps the element's properties", async () => {
  const result = await page.evaluate(() => {
    document.body.innerHTML = `<nv-probe value="3" max="8" disabled></nv-probe>`;
    const probe = document.querySelector("nv-probe")!;
    const before = [probe.value, probe.max, probe.disabled];
    probe.max = 12;
    probe.value = 5;
    probe.setAttribute("value", "1");
    return {
      before,
      after: [probe.value, probe.getAttribute("max"), probe.disabled],
      parts: [...(probe.shadowRoot?.querySelectorAll("[part]") ?? [])].map(
        (part) => part.getAttribute("part"),
      ),
      display: getComputedStyle(probe).display,
      native: Object.hasOwn(probe.dataset, "nativiumView"),
    };
  });
  expect(result).toEqual({
    before: [3, 8, true],
    after: [5, "12", true],
    parts: ["track"],
    display: "inline-block",
    native: false,
  });
});
