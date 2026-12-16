import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { nativeHost } from "#renderer";
import { dialogAnswers } from "@nativium/core/internal/headless";
import Counter from "./fixtures/Counter.svelte";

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

function answer(kind: string, message: string): string | null {
  if (message === "typed") return "typed text";
  if (message === "accept" || kind === "alert") return "";
  return null;
}

it("shows, blocks, and answers alert, confirm, and prompt as Chromium does", async () => {
  const source = `${readFileSync(
    new URL("fixtures/dialogs/probe.js", import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "")}.then((value) => JSON.stringify(value))`;
  const expectedSeen: Array<unknown> = [];
  const errors: Array<unknown> = [];
  page.on("dialog", (dialog) => {
    expectedSeen.push([dialog.type(), dialog.message(), dialog.defaultValue()]);
    const value = answer(dialog.type(), dialog.message());
    void (value == null ? dialog.dismiss() : dialog.accept(value));
  });
  page.on("console", (message) => {
    if (/^(?:Blocked|Ignored)/u.test(message.text()))
      errors.push(message.text());
  });
  const expected = String(await page.evaluate(source));
  const seen: Array<unknown> = [];
  const logged: Array<unknown> = [];
  const spy = vi.spyOn(console, "error").mockImplementation((message) => {
    if (/^(?:Blocked|Ignored)/u.test(String(message))) logged.push(message);
  });
  dialogAnswers.answer = (kind, message, value) => {
    seen.push([kind, message, value]);
    return answer(kind, message);
  };
  const app = render(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(expected),
    );
    expect(seen).toHaveLength(22);
    expect(seen).toEqual(expectedSeen);
    expect(logged).toHaveLength(6);
    expect(logged).toEqual(errors);
  } finally {
    dialogAnswers.answer = null;
    spy.mockRestore();
    await app.destroy();
  }
}, 30_000);

it("dismisses dialogs when nothing answers them, as headless Chromium does", async () => {
  const app = render(Counter, { url: URL_ });
  try {
    const view = globalThis as unknown as {
      alert: (message: string) => void;
      confirm: (message: string) => boolean;
      prompt: (message: string, value: string) => string | null;
    };
    expect([view.alert("a"), view.confirm("b"), view.prompt("c", "d")]).toEqual(
      [undefined, false, null],
    );
  } finally {
    await app.destroy();
  }
});

it("queues the host's calls while a dialog is open and replays them after it closes", async () => {
  const app = render(Counter, { url: URL_ });
  const host = nativeHost();
  const order: Array<string> = [];
  const hostOf = (): Record<string, (...args: Array<unknown>) => unknown> =>
    Reflect.get(globalThis, "__nativium") as Record<
      string,
      (...args: Array<unknown>) => unknown
    >;
  Reflect.set(host ?? {}, "probeEvent", (value: string) => {
    order.push(value);
  });
  dialogAnswers.answer = () => {
    host?.dialogPause?.();
    hostOf().probeEvent?.("queued");
    order.push("dialog");
    return "";
  };
  try {
    (globalThis as unknown as { alert: (message: string) => void }).alert("x");
    order.push("returned");
    let hasMore = true;
    while (hasMore) hasMore = hostOf().dialogResume?.() === true;
    expect(order).toEqual(["dialog", "returned", "queued"]);
    expect(hostOf()).toBe(host);
  } finally {
    dialogAnswers.answer = null;
    Reflect.deleteProperty(host ?? {}, "probeEvent");
    Reflect.deleteProperty(globalThis, "__nativium");
    await app.destroy();
  }
});
