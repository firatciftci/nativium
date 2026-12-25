import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import { dialogAnswers } from "@nativium/core/internal/headless";
import Counter from "./fixtures/Counter.ts";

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
  const app = launch(Counter, { url: URL_ });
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
  const app = launch(Counter, { url: URL_ });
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

it("queues the host's calls until the task that opened a dialog ends, and leaves the page's calls to the host alone", async () => {
  const app = launch(Counter, { url: URL_ });
  const host = nativeHost();
  if (host == null) throw new Error("no host");
  const order: Array<string> = [];
  const { alert } = globalThis as unknown as {
    alert: (message: string) => void;
  };
  Reflect.set(host, "probeEvent", (value: string) => {
    order.push(value);
    if (value === "first") alert("replayed");
  });
  const fromHost = (name: string, ...args: Array<unknown>): unknown => {
    const target = host.paused ?? host;
    const handler: unknown = Reflect.get(target, name);
    return typeof handler === "function"
      ? Reflect.apply(handler, target, args)
      : undefined;
  };
  vi.stubGlobal("__nativium", host);
  Reflect.set(host, "load", () => true);
  dialogAnswers.answer = (_, message) => {
    fromHost("dialogPause");
    fromHost("probeEvent", message);
    order.push(`dialog ${message}`);
    return "";
  };
  const load = (): unknown =>
    (Reflect.get(globalThis, "__nativium") as typeof host).load?.("/chunk.js");
  try {
    alert("first");
    expect(load()).toBe(true);
    alert("second");
    expect(load()).toBe(true);
    order.push("returned");
    while (fromHost("dialogResume") === true);
    fromHost("probeEvent", "later");
    expect(order).toEqual([
      "dialog first",
      "dialog second",
      "returned",
      "first",
      "dialog replayed",
      "second",
      "replayed",
      "later",
    ]);
  } finally {
    dialogAnswers.answer = null;
    vi.unstubAllGlobals();
    await app.destroy();
  }
});
