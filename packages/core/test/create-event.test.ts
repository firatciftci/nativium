import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const app = render(Counter);
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

type Legacy = (...args: Array<unknown>) => unknown;

function created(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of [
    "Event",
    "HTMLEvents",
    "svgevents",
    "KeyboardEvent",
    "keyboardevents",
    "MouseEvents",
    "UIEvents",
    "CustomEvent",
    "FocusEvent",
    "MessageEvent",
    "CompositionEvent",
    "PointerEvent",
    "ErrorEvent",
    "Foo",
    "",
  ])
    try {
      const event = document.createEvent(name);
      out[name] = [
        Object.prototype.toString.call(event),
        event.type,
        event.bubbles,
        event.cancelable,
        event.isTrusted,
      ];
    } catch (error) {
      out[name] = String(error);
    }
  try {
    document.body.dispatchEvent(document.createEvent("Event"));
    out.uninitialized = "dispatched";
  } catch (error) {
    out.uninitialized = String(error);
  }
  const event = document.createEvent("Event");
  Reflect.apply(Reflect.get(event, "initEvent") as Legacy, event, [
    "keyup",
    true,
  ]);
  const listener = (seen: Event): void => {
    out.dispatched = [
      seen.bubbles,
      seen.cancelable,
      seen.isTrusted,
      seen.target === document.body,
    ];
  };
  document.addEventListener("keyup", listener);
  document.body.dispatchEvent(event);
  document.removeEventListener("keyup", listener);
  try {
    Reflect.apply(Reflect.get(document, "createEvent") as Legacy, document, []);
  } catch (error) {
    out.none = String(error);
  }
  out.length = (Reflect.get(document, "createEvent") as Legacy).length;
  return out;
}

it("creates legacy events like Chromium", async () => {
  expect(created()).toEqual(await page.evaluate(created));
});
