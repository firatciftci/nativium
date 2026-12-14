import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

async function scenario(): Promise<unknown> {
  localStorage.clear();
  sessionStorage.clear();
  const log: Array<unknown> = [];
  const frame = document.createElement("iframe");
  frame.srcdoc = "<!doctype html><body>";
  await new Promise((resolve) => {
    frame.addEventListener("load", resolve);
    document.body.append(frame);
  });
  const inner = frame.contentWindow as Window & typeof globalThis;
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const record =
    (where: string, view: { localStorage: Storage; sessionStorage: Storage }) =>
    (event: StorageEvent): void => {
      log.push([
        where,
        event.constructor.name,
        event.bubbles,
        event.cancelable,
        event.isTrusted,
        event.key,
        event.oldValue,
        event.newValue,
        event.url === document.URL
          ? "top"
          : event.url === frame.contentDocument?.URL
            ? "frame"
            : event.url,
        event.storageArea === view.localStorage
          ? "local"
          : event.storageArea === view.sessionStorage
            ? "session"
            : String(event.storageArea),
        Object.is(event.target, view),
      ]);
    };
  addEventListener("storage", record("top", globalThis));
  inner.addEventListener("storage", record("frame", inner));
  localStorage.setItem("a", "1");
  log.push(["sync", log.length]);
  await settle();
  inner.localStorage.setItem("a", "2");
  inner.localStorage.setItem("a", "2");
  await settle();
  sessionStorage.setItem("s", "x");
  await settle();
  inner.sessionStorage.removeItem("s");
  inner.sessionStorage.removeItem("s");
  await settle();
  localStorage.setItem("b", "3");
  inner.localStorage.removeItem("a");
  await settle();
  inner.localStorage.clear();
  inner.localStorage.clear();
  await settle();
  log.push([
    "read",
    inner.localStorage.length,
    localStorage.getItem("b"),
    inner.sessionStorage.length,
  ]);
  frame.remove();
  return log;
}

it("fires storage events in every other same-origin document like Chromium", async () => {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
