import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const URL_ = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(URL_);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

const BOX = "display: inline-block; width: 20px; height: 10px";

const CASES = {
  "a closed details": `<details id=parent><summary><i id=summary style="${BOX}"></i></summary><i style="${BOX}"></i><p>more</p></details>`,
  "a list item": `<ul style="margin: 0; padding: 0"><li id=parent><i id=shown style="${BOX}"></i></li></ul>`,
  "a list item with its marker inside": `<ul style="margin: 0; padding: 0; list-style: inside"><li id=parent><i id=shown style="${BOX}"></i></li></ul>`,
} as const;

it.for(
  Object.entries(CASES).flatMap(([name, html]) =>
    ["block", "inline", "contents"].map(
      (display) => [name, display, html] as const,
    ),
  ),
)("lays out %s that is %s as Chromium does", async ([, display, html]) => {
  const source = `(async () => {
    document.body.style.cssText = "margin: 0; font-size: 0; line-height: 0";
    document.body.innerHTML = ${JSON.stringify(`<div id=box><i id=before style="${BOX}"></i>${html}<i id=after style="${BOX}"></i></div>`)};
    const parent = document.querySelector("#parent");
    parent.style.display = "${display}";
    const lines = [];
    const measure = () => {
      lines.push([...document.querySelectorAll("#box, #before, #summary, #shown, #after")].map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [element.id, x, y, width, height].join(" ");
      }));
    };
    measure();
    parent.toggleAttribute("open");
    measure();
    parent.toggleAttribute("open");
    document.body.style.fontSize = "16px";
    lines.push([...document.querySelectorAll("#before, #summary, #shown, #after")].map((element) => element.id + " " + (element.getBoundingClientRect().x > 20)));
    return JSON.stringify(lines);
  })()`;
  await page.goto(URL_);
  const expected = JSON.parse(String(await page.evaluate(source))) as unknown;
  const app = launch(() => {}, { url: URL_ });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
