import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const app = render(Counter);
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

async function letters(): Promise<Array<unknown>> {
  const frame = async (): Promise<void> =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 0);
      });
    });
  const root = document.createElement("div");
  root.innerHTML = `<style>.fl{font:16px/20px monospace;width:400px;margin:0}.fl::first-letter{font-size:40px;color:rgb(255 0 0);text-transform:uppercase}</style><p class="fl">hello world</p>`;
  document.body.append(root);
  const paragraph = root.querySelector("p");
  const text = paragraph?.firstChild;
  if (paragraph == null || !(text instanceof Text)) return [];
  const read = (): Array<unknown> => {
    const range = document.createRange();
    const heights: Array<Array<number>> = [];
    for (const [start, end] of [
      [0, 1],
      [1, 2],
      [0, 3],
    ] as const) {
      if (end > text.length) continue;
      range.setStart(text, start);
      range.setEnd(text, end);
      heights.push(
        Array.from(range.getClientRects(), (rect) =>
          rect.height > 30 ? 1 : 0,
        ),
      );
    }
    const box = paragraph.getBoundingClientRect();
    const caret = document.caretPositionFromPoint(box.x + 2, box.y + 10);
    const style = getComputedStyle(paragraph, "::first-letter");
    return [
      heights,
      paragraph.getBoundingClientRect().height > 30,
      style.fontSize,
      style.color,
      getComputedStyle(paragraph, ":first-letter").fontSize,
      Reflect.get(paragraph, "innerText"),
      caret?.offsetNode === text ? caret.offset : caret?.offsetNode.nodeName,
    ];
  };
  await frame();
  const out: Array<unknown> = [read()];
  text.data = "(yes) it changed";
  await frame();
  out.push(read());
  paragraph.prepend(document.createElement("span"), "ab");
  text.data = "cd";
  await frame();
  out.push(read());
  paragraph.classList.remove("fl");
  await frame();
  out.push(read());
  root.remove();
  return out;
}

it("::first-letter follows text changes like Chromium", async () => {
  const expected: unknown = await page.evaluate(`(${letters.toString()})()`);
  expect(await letters()).toEqual(expected);
});

function initialLetter(): Array<string> {
  const root = document.createElement("div");
  root.innerHTML = `<style>.il{font:16px/20px monospace;width:400px;margin:0}.il::first-letter{initial-letter:3;text-indent:4px;vertical-align:top}</style><p class="il">hello world</p>`;
  document.body.append(root);
  const paragraph = root.querySelector("p");
  if (paragraph == null) return [];
  const style = getComputedStyle(paragraph, "::first-letter");
  const out = [
    "font-size",
    "line-height",
    "vertical-align",
    "text-indent",
    "float",
    "display",
    "box-sizing",
    "initial-letter",
  ].map((name) => `${name}: ${style.getPropertyValue(name)}`);
  root.remove();
  return out;
}

it("::first-letter with initial-letter reports computed values like Chromium", async () => {
  const expected: unknown = await page.evaluate(
    `(${initialLetter.toString()})()`,
  );
  expect(initialLetter()).toEqual(expected);
});
