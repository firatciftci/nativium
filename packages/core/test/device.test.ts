import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

type Battery = EventTarget & {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
};

const windowOrientation = (): number => Reflect.get(globalThis, "orientation");

function callNavigator(key: string, args: Array<unknown>): unknown {
  return Reflect.apply(
    Reflect.get(navigator, key) as (...values: Array<unknown>) => unknown,
    navigator,
    args,
  );
}

type Connection = EventTarget & {
  type: string;
  effectiveType: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
};

it("sanitizes vibration patterns as Chromium does", async () => {
  const app = render(Counter);
  expect(navigator.vibrate(200)).toBe(true);
  expect(navigator.vibrate([100, 50, 100, 50])).toBe(true);
  expect(
    navigator.vibrate(
      Array.from({ length: 120 }, (_, index) => 20_000 + index),
    ),
  ).toBe(true);
  expect(navigator.vibrate([0, 0, 0])).toBe(true);
  expect(callNavigator("vibrate", ["x"])).toBe(true);
  expect(() => callNavigator("vibrate", [])).toThrow(
    "Failed to execute 'vibrate' on 'Navigator': 1 argument required, but only 0 present.",
  );
  const [single, even, long, zeros, text] = app.device.vibrations;
  expect(single).toEqual([200]);
  expect(even).toEqual([100, 50, 100]);
  expect(long).toHaveLength(99);
  expect(Math.max(...(long ?? []))).toBe(10_000);
  expect(zeros).toEqual([]);
  expect(text).toEqual([]);
  app.setHidden(true);
  expect(navigator.vibrate(100)).toBe(false);
  app.setHidden(false);
  await app.destroy();
});

it("holds the screen awake while a wake lock is active and releases it when hidden", async () => {
  const app = render(Counter);
  const first = await navigator.wakeLock.request("screen");
  const second = await navigator.wakeLock.request();
  expect(app.device.isAwake).toBe(true);
  const events: Array<string> = [];
  first.onrelease = (event) => {
    events.push(`${event.type} ${event.bubbles} ${event.cancelable}`);
  };
  await first.release();
  await first.release();
  expect([first.released, second.released, app.device.isAwake]).toEqual([
    true,
    false,
    true,
  ]);
  app.setHidden(true);
  expect([second.released, app.device.isAwake]).toEqual([true, false]);
  expect(events).toEqual(["release false false"]);
  await expect(navigator.wakeLock.request("screen")).rejects.toThrow(
    "The requesting page is not visible",
  );
  await expect(
    navigator.wakeLock.request("system" as WakeLockType),
  ).rejects.toThrow(
    "Failed to execute 'request' on 'WakeLock': The provided value 'system' is not a valid enum value of type WakeLockType.",
  );
  app.setHidden(false);
  await app.destroy();
});

it("reports and locks the screen orientation, firing change before orientationchange", async () => {
  const app = render(Counter);
  const { orientation } = screen;
  expect([orientation.type, orientation.angle, windowOrientation()]).toEqual([
    "portrait-primary",
    0,
    0,
  ]);
  const events: Array<string> = [];
  orientation.addEventListener("change", () => {
    events.push(`change ${orientation.type}`);
  });
  addEventListener("orientationchange", () => {
    events.push(`orientationchange ${windowOrientation()}`);
  });
  app.prefer({ width: 844, height: 390 });
  expect(events).toEqual(["change landscape-primary", "orientationchange 90"]);
  await orientation.lock("landscape");
  expect(app.device.locked).toBe("landscape");
  const replaced = orientation.lock("portrait");
  orientation.unlock();
  await expect(replaced).rejects.toThrow(
    "A call to screen.orientation.lock() or screen.orientation.unlock() canceled this call.",
  );
  expect(app.device.locked).toBeNull();
  await expect(
    orientation.lock("sideways" as OrientationLockType),
  ).rejects.toThrow(
    "Failed to execute 'lock' on 'ScreenOrientation': The provided value 'sideways' is not a valid enum value of type OrientationLockType.",
  );
  await app.destroy();
});

it("updates the battery and fires its events in Chromium's order", async () => {
  const app = render(Counter);
  const battery = (await callNavigator("getBattery", [])) as Battery;
  const pending = [
    callNavigator("getBattery", []),
    callNavigator("getBattery", []),
  ];
  expect(pending[0]).toBe(pending[1]);
  expect([
    battery.charging,
    battery.chargingTime,
    battery.dischargingTime,
    battery.level,
  ]).toEqual([true, 0, Infinity, 1]);
  const events: Array<string> = [];
  for (const type of [
    "chargingchange",
    "chargingtimechange",
    "dischargingtimechange",
    "levelchange",
  ])
    battery.addEventListener(type, () => {
      events.push(type);
    });
  app.device.setBattery({
    charging: false,
    chargingTime: Infinity,
    dischargingTime: 7200,
    level: 0.42,
  });
  app.settle();
  expect(events).toEqual([
    "chargingchange",
    "chargingtimechange",
    "dischargingtimechange",
    "levelchange",
  ]);
  expect([battery.charging, battery.dischargingTime, battery.level]).toEqual([
    false,
    7200,
    0.42,
  ]);
  await app.destroy();
});

it("rounds the network estimates and fires change then typechange", async () => {
  const app = render(Counter);
  const connection = Reflect.get(navigator, "connection") as Connection;
  expect([
    connection.type,
    connection.effectiveType,
    connection.rtt,
    connection.downlink,
    connection.downlinkMax,
    connection.saveData,
  ]).toEqual(["wifi", "4g", 125, 2.35, Infinity, false]);
  const events: Array<string> = [];
  connection.addEventListener("change", () => {
    events.push(`change ${connection.effectiveType}`);
  });
  connection.addEventListener("typechange", () => {
    events.push(`typechange ${connection.type}`);
  });
  app.device.setNetwork({
    type: "cellular",
    rtt: 1500,
    downlink: 0.05,
    saveData: true,
  });
  app.device.setNetwork({
    type: "cellular",
    rtt: 1500,
    downlink: 0.05,
    saveData: true,
  });
  app.settle();
  expect(events).toEqual(["change 2g", "typechange cellular"]);
  expect([connection.rtt, connection.downlink, connection.saveData]).toEqual([
    1500,
    0.05,
    true,
  ]);
  await app.destroy();
});

it("mirrors the network estimates and device memory into a worker", async () => {
  const app = render(Counter);
  const evaluate = Reflect.get(globalThis, "eval") as (
    source: string,
  ) => unknown;
  const body = `
    const read = () => [navigator.connection.type, navigator.connection.effectiveType, navigator.connection.rtt, navigator.deviceMemory];
    navigator.connection.onchange = () => postMessage(["change", ...read()]);
    navigator.connection.ontypechange = () => postMessage(["typechange", navigator.connection.type]);
    postMessage(["start", ...read()]);
  `;
  const messages: Array<unknown> = [];
  const worker = evaluate(
    `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" })))`,
  ) as Worker;
  const waiting: { count: number; resolve: () => void } = {
    count: 0,
    resolve: () => {},
  };
  worker.addEventListener("message", (event) => {
    messages.push(event.data);
    if (messages.length === waiting.count) waiting.resolve();
  });
  const received = async (count: number): Promise<void> =>
    new Promise((resolve) => {
      Object.assign(waiting, { count, resolve });
    });
  await received(1);
  app.device.setNetwork({ type: "cellular", rtt: 1500 });
  app.settle();
  await received(3);
  worker.terminate();
  const memory: unknown = Reflect.get(navigator, "deviceMemory");
  expect(messages).toEqual([
    ["start", "wifi", "4g", 125, memory],
    ["change", "cellular", "2g", 1500, memory],
    ["typechange", "cellular"],
  ]);
  await app.destroy();
});

it("sets and clears the app badge with Chromium's conversions", async () => {
  const app = render(Counter);
  await navigator.setAppBadge(3);
  expect(app.device.badge).toBe(3);
  await navigator.setAppBadge();
  expect(app.device.badge).toBe("flag");
  await callNavigator("setAppBadge", [7.9]);
  expect(app.device.badge).toBe(7);
  await navigator.clearAppBadge();
  expect(app.device.badge).toBe(0);
  await callNavigator("setAppBadge", [null]);
  expect(app.device.badge).toBe(0);
  await expect(callNavigator("setAppBadge", [-1])).rejects.toThrow(
    "Failed to execute 'setAppBadge' on 'Navigator': Value is outside the 'unsigned long long' value range.",
  );
  await expect(callNavigator("setAppBadge", [NaN])).rejects.toThrow(
    "Value is not of type 'unsigned long long'.",
  );
  expect(app.device.badge).toBe(0);
  await app.destroy();
});
