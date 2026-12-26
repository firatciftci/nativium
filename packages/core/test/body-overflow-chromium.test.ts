import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");
const server = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(
    `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();

afterAll(async () => {
  await browser.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

async function measured(css: string): Promise<Array<unknown>> {
  const style = document.createElement("style");
  style.textContent = `* { margin: 0; scrollbar-width: none } #first, #last { height: 20px } #first { margin-top: 30px } #tall { height: 3000px } #bar { position: sticky; top: 0; height: 10px } ${css}`;
  document.head.append(style);
  document.body.innerHTML =
    "<div id=first></div><div id=bar></div><div id=tall></div><div id=last></div>";
  const root = document.documentElement;
  const { body } = document;
  const out: Array<unknown> = [];
  const round = (value: number): number => Math.round(value);
  const log = (label: string): void => {
    const [first, bar, last] = ["first", "bar", "last"].map((id) =>
      round(
        document.querySelector(`#${id}`)?.getBoundingClientRect().top ?? NaN,
      ),
    );
    const { top, height } = body.getBoundingClientRect();
    const { overflowX, overflowY } = getComputedStyle(body);
    out.push([
      label,
      ["page", round(scrollY), round(root.scrollTop), root.scrollHeight],
      ["body", round(body.scrollTop), body.scrollHeight, body.clientHeight],
      ["boxes", round(top), round(height), first, bar, last],
      ["style", overflowX, overflowY],
      ["hit", document.elementFromPoint(5, 700)?.id],
    ]);
  };
  log("start");
  scrollTo(0, 700);
  log("the page scrolled");
  body.scrollTop = 300;
  log("the body scrolled");
  scrollTo(0, 0);
  body.scrollTop = 0;
  document.querySelector("#last")?.scrollIntoView();
  log("the last one in view");
  await Promise.resolve();
  return out;
}

async function changed(): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const root = document.documentElement;
  const make = (overflow: string): HTMLElement => {
    const body = document.createElement("body");
    body.style.cssText = `margin: 0; height: 200px; overflow: ${overflow}`;
    body.innerHTML = "<div style='height: 3000px'></div><i></i>";
    return body;
  };
  const log = (label: string): void => {
    scrollTo(0, 0);
    scrollTo(0, 400);
    const { body } = document;
    body.scrollTop = 0;
    body.scrollTop = 50;
    out.push([
      label,
      scrollY,
      root.scrollHeight,
      body.scrollTop,
      getComputedStyle(body).overflow,
      getComputedStyle(body.querySelector("i")!).overflow,
    ]);
    body.scrollTop = 0;
  };
  const first = make("auto");
  document.body = first;
  log("a body with its own overflow");
  root.style.overflowX = "hidden";
  log("the root has some too");
  root.style.overflowX = "";
  log("the root has none again");
  const second = make("hidden auto");
  first.before(second);
  log("another body comes first");
  out.push(first.scrollHeight, first.clientHeight);
  first.scrollTop = 60;
  out.push(first.scrollTop);
  first.scrollTop = 0;
  second.remove();
  log("the other one is gone");
  first.style.overflow = "visible";
  log("visible");
  first.style.overflow = "inherit";
  root.style.overflow = "clip";
  log("inherited");
  root.style.overflow = "";
  first.style.overflow = "auto";
  first.querySelector("i")!.style.overflow = "inherit";
  log("inherited from the body");
  first.style.contain = "layout";
  log("a contained body");
  first.style.contain = "";
  root.style.contain = "layout";
  log("a contained root");
  root.removeAttribute("style");
  await Promise.resolve();
  return out;
}

function locked(): Array<unknown> {
  const out: Array<unknown> = [];
  const { body } = document;
  body.innerHTML = "<div style='height: 3000px'></div>";
  body.style.margin = "0";
  scrollTo(0, 500);
  const log = (label: string): void => {
    out.push([
      label,
      scrollY,
      document.documentElement.scrollHeight,
      body.getBoundingClientRect().top,
      body.clientHeight,
    ]);
  };
  log("open");
  body.style.overflow = "hidden";
  log("locked");
  scrollTo(0, 600);
  log("moved by a script");
  body.style.overflow = "";
  log("open again");
  body.style.cssText = "margin: 0; overflow: hidden; height: 100%";
  log("locked at the height of its content");
  return out;
}

const PAGES: Record<string, string> = {
  "a body that fills the screen and scrolls":
    "html, body { height: 100% } body { overflow: auto }",
  "a body that only hides what's beside it":
    "html, body { height: 100% } body { overflow-x: hidden }",
  "a body that scrolls down only":
    "html, body { height: 100% } body { overflow: hidden scroll }",
  "a root and a body that both scroll":
    "html, body { height: 100% } html { overflow: auto } body { overflow: auto }",
  "a root that hides and a body that scrolls":
    "html, body { height: 100% } html { overflow: hidden } body { overflow-y: auto }",
  "a body that hides": "html, body { height: 100% } body { overflow: hidden }",
  "a body that clips": "html, body { height: 100% } body { overflow: clip }",
  "a body as tall as its content": "body { overflow: auto }",
  "a body with a minimum height":
    "body { min-height: 100vh; overflow-x: hidden }",
  "a flex body":
    "html, body { height: 100% } body { display: flex; flex-direction: column; overflow-y: auto } #tall { flex: none }",
};

function scripted(): Array<unknown> {
  document.body.innerHTML = ["visible", "clip", "hidden", "auto"]
    .map(
      (overflow) =>
        `<div style="width: 50px; height: 50px; overflow: ${overflow}"><p style="width: 200px; height: 200px"></p></div>`,
    )
    .join("");
  return [...document.querySelectorAll("div")].map((box) => {
    box.scrollTop = 20;
    box.scrollBy(10, 10);
    box.scrollLeft += 5;
    return [box.scrollLeft, box.scrollTop];
  });
}

async function compare(run: () => unknown): Promise<void> {
  await page.goto(url);
  const expected = await page.evaluate(run);
  const app = launch(() => {}, { url });
  try {
    expect(await run()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

for (const [name, css] of Object.entries(PAGES))
  it(`lays out and scrolls ${name}, as Chromium does`, async () => {
    await page.goto(url);
    const expected = await page.evaluate(measured, css);
    const app = launch(() => {}, { url });
    try {
      expect(await measured(css)).toEqual(expected);
    } finally {
      await app.destroy();
    }
  });

it("moves the overflow when the bodies or the root change, as Chromium does", async () => {
  await compare(changed);
});

it("keeps its place when a dialog locks the page, as Chromium does", async () => {
  await compare(locked);
});

it("lets a script scroll a box only when it's a scroll container, as Chromium does", async () => {
  await compare(scripted);
});
