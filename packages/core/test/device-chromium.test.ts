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

async function probe(): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  const run = async (body: () => unknown): Promise<unknown> => {
    try {
      const value = await body();
      return typeof value === "number" && !Number.isFinite(value)
        ? String(value)
        : value;
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const member = (target: object, key: string): unknown =>
    Reflect.get(target, key);
  const own = (name: string): Array<string> =>
    Object.getOwnPropertyNames(
      (member(globalThis, name) as { prototype: object }).prototype,
    ).toSorted((a, b) => a.localeCompare(b));
  const call = (key: string, args: Array<unknown>): unknown =>
    Reflect.apply(
      member(navigator, key) as (...values: Array<unknown>) => unknown,
      navigator,
      args,
    );
  const vibrateWith = (...args: Array<unknown>): unknown =>
    call("vibrate", args);
  result.vibrate = await Promise.all([
    run(() => vibrateWith(200)),
    run(() => vibrateWith([])),
    run(() => vibrateWith("x")),
    run(() => vibrateWith(-1)),
    run(() => vibrateWith({})),
    run(() => vibrateWith([1, "a"])),
    run(() => vibrateWith(Array.from({ length: 200 }, (_, index) => index))),
    run(() => vibrateWith()),
    run(() => vibrateWith({ [Symbol.iterator]: 1 })),
  ]);
  const badgeWith = async (...args: Array<unknown>): Promise<unknown> =>
    call("setAppBadge", args);
  result.badge = [
    (member(navigator, "setAppBadge") as () => void).length,
    (member(navigator, "clearAppBadge") as () => void).length,
    Object.prototype.toString.call(call("setAppBadge", [1])),
    ...(await Promise.all(
      [
        [],
        [3],
        [0],
        [null],
        ["7"],
        [1.5],
        [-0.5],
        [-1],
        ["x"],
        [NaN],
        [Infinity],
        [2 ** 53],
        [Number.MAX_SAFE_INTEGER],
        [10n],
      ].map(async (args) => run(async () => badgeWith(...args))),
    )),
    await run(async () => call("clearAppBadge", [])),
  ];
  result.wakeLock = [
    await run(async () => navigator.wakeLock.request("system" as WakeLockType)),
    await run(() => Object.prototype.toString.call(navigator.wakeLock)),
  ];
  const { orientation } = screen;
  result.orientation = [
    orientation.type,
    orientation.angle,
    member(globalThis, "orientation"),
    Object.prototype.toString.call(orientation),
    orientation.onchange,
    orientation.unlock(),
    screen.orientation === orientation,
    await run(async () =>
      (orientation.lock as (...args: Array<unknown>) => Promise<void>)(),
    ),
    await run(async () => orientation.lock("sideways" as OrientationLockType)),
  ];
  const battery = (await call("getBattery", [])) as {
    charging: boolean;
    level: number;
    onlevelchange: unknown;
  };
  result.battery = [
    Object.prototype.toString.call(battery),
    typeof battery.charging,
    typeof battery.level,
    new Set([call("getBattery", []), call("getBattery", [])]).size,
    battery.onlevelchange,
  ];
  const connection = Reflect.get(navigator, "connection") as EventTarget & {
    effectiveType: string;
    rtt: number;
    downlink: number;
    saveData: boolean;
    onchange: unknown;
  };
  result.connection = [
    Object.prototype.toString.call(connection),
    ["slow-2g", "2g", "3g", "4g"].includes(connection.effectiveType),
    connection.rtt % 25,
    typeof connection.downlink,
    typeof connection.saveData,
    connection.onchange,
  ];
  result.constructors = await Promise.all(
    [
      "BatteryManager",
      "NetworkInformation",
      "ScreenOrientation",
      "WakeLock",
      "WakeLockSentinel",
    ].map(async (name) =>
      run(() => new (Reflect.get(globalThis, name) as new () => unknown)()),
    ),
  );
  result.prototypes = [
    own("BatteryManager"),
    own("ScreenOrientation"),
    own("WakeLock"),
    own("WakeLockSentinel"),
    own("NetworkInformation").filter(
      (name) => !["downlinkMax", "ontypechange", "type"].includes(name),
    ),
  ];
  return result;
}

it("exposes vibrate, wake lock, orientation, battery, and network information like Chromium on a phone", async () => {
  const expected = await page.evaluate(`(${probe.toString()})()`);
  const app = render(Counter);
  expect(await probe()).toEqual(expected);
  const information = Reflect.get(globalThis, "NetworkInformation") as {
    prototype: object;
  };
  expect(Object.getOwnPropertyNames(information.prototype)).toEqual(
    expect.arrayContaining(["type", "downlinkMax", "ontypechange"]),
  );
  await app.destroy();
});
