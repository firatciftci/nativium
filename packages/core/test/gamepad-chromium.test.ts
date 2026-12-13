import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto("https://app.test/");

afterAll(async () => {
  await browser.close();
});

function probe(): string {
  const out: Record<string, unknown> = {};
  const global = (name: string): new (...args: Array<unknown>) => object =>
    Reflect.get(globalThis, name) as new (...args: Array<unknown>) => object;
  const own = (target: object): Array<string> =>
    Reflect.ownKeys(target)
      .map(String)
      .toSorted((a, b) => a.localeCompare(b));
  const attempt = (body: () => unknown): Array<unknown> => {
    try {
      return ["ok", body()];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  out.interfaces = [
    "Gamepad",
    "GamepadButton",
    "GamepadEvent",
    "GamepadHapticActuator",
    "GamepadTouch",
  ].map((name) => {
    const type = global(name) as
      | ((new (...args: Array<unknown>) => object) & { prototype: object })
      | undefined;
    if (type == null) return [name, null];
    return [
      name,
      type.length,
      own(type.prototype),
      attempt(() => Reflect.construct(type, [])),
      Object.getPrototypeOf(type.prototype) === Event.prototype,
    ];
  });
  const getGamepads = Reflect.get(Navigator.prototype, "getGamepads") as (
    ...args: Array<unknown>
  ) => unknown;
  const pads = navigator.getGamepads();
  out.pads = [
    Array.isArray(pads),
    pads.length,
    pads.every((pad) => pad === null),
    pads === navigator.getGamepads(),
    Object.isFrozen(pads),
    getGamepads.length,
    attempt(() => Reflect.apply(getGamepads, {}, [])),
  ];
  const Constructed = global("GamepadEvent") as new (
    type: string,
    init?: object,
  ) => Event & { gamepad: unknown };
  const event = new Constructed("gamepadconnected");
  out.event = [
    event.gamepad,
    event.bubbles,
    event.cancelable,
    event.isTrusted,
    new Constructed("x", { gamepad: null }).gamepad,
    new Constructed("x", { bubbles: true, cancelable: true }).cancelable,
    attempt(() => new Constructed("x", { gamepad: {} })),
    attempt(() => new Constructed("x", { gamepad: 1 })),
    attempt(() => Reflect.construct(Constructed, [])),
    attempt(() => Reflect.apply(Constructed, null, ["x"])),
  ];
  out.handlers = [
    "ongamepadconnected" in globalThis,
    "ongamepaddisconnected" in globalThis,
    "ongamepadconnected" in document.body,
    "ongamepadrawinputchanged" in globalThis,
  ];
  return JSON.stringify(out);
}

it("matches Chromium's Gamepad API surface without a gamepad", async () => {
  const app = render(Counter);
  expect(JSON.parse(probe())).toEqual(JSON.parse(await page.evaluate(probe)));
  await app.destroy();
});
