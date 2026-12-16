import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

function shape(): unknown {
  const keys = Object.getOwnPropertyNames(Screen.prototype).toSorted((a, b) =>
    a.localeCompare(b),
  );
  const descriptors = keys.map((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(Screen.prototype, key);
    return [
      key,
      typeof descriptor?.get,
      typeof descriptor?.set,
      descriptor?.enumerable,
    ];
  });
  const values = keys
    .filter((key) => key !== "constructor" && key !== "orientation")
    .map((key) => [key, Reflect.get(screen, key) as unknown]);
  const handler = (): void => {};
  Reflect.set(screen, "onchange", handler);
  const isSet = Reflect.get(screen, "onchange") === handler;
  Reflect.set(screen, "onchange", null);
  return {
    descriptors,
    values,
    isSet,
    matches: [
      screen.availWidth === screen.width,
      screen.availHeight === screen.height,
      screen.width === innerWidth,
    ],
    tag: Object.prototype.toString.call(screen),
  };
}

function listen(): void {
  const log: Array<unknown> = [];
  Reflect.set(globalThis, "screenLog", log);
  (screen as unknown as EventTarget).addEventListener("change", (event) => {
    log.push([
      "change",
      event.constructor.name,
      event.bubbles,
      event.cancelable,
      event.isTrusted,
      screen.width,
      screen.height,
      screen.availWidth,
      screen.availHeight,
    ]);
  });
  Reflect.set(screen, "onchange", () => log.push(["onchange"]));
}

function logged(): unknown {
  return Reflect.get(globalThis, "screenLog");
}

it("exposes Screen's members and fires change when the screen size changes, as Chromium does", async () => {
  const expected = [await page.evaluate(shape)];
  await page.evaluate(listen);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => new Promise(requestAnimationFrame));
  expected.push(await page.evaluate(logged));
  const app = render(Counter, { url: ORIGIN });
  try {
    const actual = [shape()];
    listen();
    app.prefer({ width: 844, height: 390 });
    app.prefer({ width: 390, height: 844 });
    actual.push(logged());
    expect(actual).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
