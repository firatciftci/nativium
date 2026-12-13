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
      return await body();
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const global = (name: string): new (...args: Array<unknown>) => object =>
    Reflect.get(globalThis, name) as new (...args: Array<unknown>) => object;
  const own = (name: string): Array<string> =>
    Object.getOwnPropertyNames(global(name).prototype).toSorted((a, b) =>
      a.localeCompare(b),
    );
  const names = [
    "Sensor",
    "Accelerometer",
    "LinearAccelerationSensor",
    "GravitySensor",
    "Gyroscope",
    "OrientationSensor",
    "AbsoluteOrientationSensor",
    "RelativeOrientationSensor",
    "SensorErrorEvent",
    "DeviceOrientationEvent",
    "DeviceMotionEvent",
    "DeviceMotionEventAcceleration",
    "DeviceMotionEventRotationRate",
  ];
  result.shapes = names.map((name): Array<unknown> => {
    const parent = Object.getPrototypeOf(global(name).prototype) as object;
    return [name, global(name).length, parent.constructor.name, own(name)];
  });
  result.constructors = await Promise.all(
    [
      ["Sensor"],
      ["OrientationSensor"],
      ["DeviceMotionEventAcceleration"],
      ["DeviceMotionEventRotationRate"],
      ["Accelerometer", 5],
      ["Accelerometer", { frequency: NaN }],
      ["Gyroscope", { frequency: "x" }],
      ["GravitySensor", { referenceFrame: "x" }],
      ["AbsoluteOrientationSensor", { referenceFrame: "x" }],
      ["RelativeOrientationSensor", 1],
      ["SensorErrorEvent", "error"],
      ["SensorErrorEvent", "error", {}],
      ["SensorErrorEvent", "error", { error: 1 }],
      ["DeviceOrientationEvent"],
      ["DeviceOrientationEvent", "x", 1],
      ["DeviceOrientationEvent", "x", { alpha: NaN }],
      ["DeviceMotionEvent", "x", { interval: NaN }],
      ["DeviceMotionEvent", "x", { acceleration: 5 }],
      ["DeviceMotionEvent", "x", { rotationRate: { beta: "y" } }],
      ["DeviceMotionEvent", "x", { acceleration: { x: NaN } }],
    ].map(async ([name, ...args]) =>
      run(() => {
        const made = new (global(String(name)))(...args);
        return Object.prototype.toString.call(made);
      }),
    ),
  );
  const orientation = new (global("DeviceOrientationEvent"))("x", {
    alpha: 1,
    beta: "2",
    gamma: null,
    absolute: 1,
    bubbles: true,
  }) as DeviceOrientationEvent;
  const motion = new (global("DeviceMotionEvent"))("x", {
    acceleration: { x: 1, y: "2" },
    accelerationIncludingGravity: null,
    rotationRate: { alpha: 3 },
    interval: 16,
  }) as DeviceMotionEvent;
  const empty = new (global("DeviceMotionEvent"))("y") as DeviceMotionEvent;
  result.events = [
    [
      orientation.alpha,
      orientation.beta,
      orientation.gamma,
      orientation.absolute,
      orientation.bubbles,
    ],
    [
      motion.acceleration?.x,
      motion.acceleration?.y,
      motion.acceleration?.z,
      motion.accelerationIncludingGravity?.x,
      motion.rotationRate?.alpha,
      motion.rotationRate?.beta,
      motion.interval,
      Object.is(motion.acceleration, motion.acceleration),
      Object.prototype.toString.call(motion.acceleration),
    ],
    [
      empty.acceleration,
      empty.accelerationIncludingGravity,
      empty.rotationRate,
      empty.interval,
    ],
  ];
  const error = new (global("SensorErrorEvent"))("error", {
    error: new DOMException("m", "NotReadableError"),
  }) as Event & { error: DOMException };
  result.error = [error.error.name, error.bubbles, error.cancelable];
  const accelerometer = new (global("Accelerometer"))({
    frequency: 1000,
  }) as EventTarget & {
    activated: boolean;
    hasReading: boolean;
    x: number | null;
    timestamp: number | null;
    onreading: unknown;
    start: () => void;
    stop: () => void;
  };
  result.idle = [
    accelerometer.activated,
    accelerometer.hasReading,
    accelerometer.x,
    accelerometer.timestamp,
    accelerometer.onreading,
  ];
  const relative = new (global("RelativeOrientationSensor"))() as {
    quaternion: unknown;
    populateMatrix: (target: unknown) => void;
  };
  result.matrix = [
    relative.quaternion,
    await run(() => relative.populateMatrix(new Float32Array(16))),
    await run(() => relative.populateMatrix(new Float32Array(4))),
    await run(() => relative.populateMatrix([])),
  ];
  const seen: Array<unknown> = [];
  accelerometer.addEventListener("error", (event) => {
    const { error: failure } = event as Event & { error: DOMException };
    seen.push([
      "error",
      accelerometer.activated,
      failure.name,
      failure.message,
      event.isTrusted,
    ]);
  });
  accelerometer.start();
  accelerometer.start();
  seen.push("sync");
  await new Promise((resolve) => setTimeout(resolve, 300));
  const stopped = new (global("Gyroscope"))() as typeof accelerometer;
  stopped.addEventListener("error", () => {
    seen.push("stopped error");
  });
  stopped.start();
  stopped.stop();
  await new Promise((resolve) => setTimeout(resolve, 300));
  result.lifecycle = seen;
  const fired: Array<unknown> = [];
  const listen = (type: string): void => {
    addEventListener(type, (event) => {
      const data = event as Event & {
        alpha?: number | null;
        absolute?: boolean;
        acceleration?: { x: number | null } | null;
        rotationRate?: { alpha: number | null } | null;
        interval?: number;
      };
      fired.push([
        type,
        data.constructor.name,
        data.isTrusted,
        data.alpha ?? null,
        data.absolute ?? null,
        data.acceleration?.x ?? null,
        data.rotationRate?.alpha ?? null,
        data.interval ?? null,
        data.bubbles,
        data.cancelable,
      ]);
    });
  };
  listen("deviceorientation");
  listen("deviceorientationabsolute");
  listen("devicemotion");
  await new Promise((resolve) => setTimeout(resolve, 600));
  result.fired = fired.toSorted((a, b) =>
    String((a as Array<unknown>)[0]).localeCompare(
      String((b as Array<unknown>)[0]),
    ),
  );
  const requestPermission = Reflect.get(
    DeviceMotionEvent,
    "requestPermission",
  ) as () => Promise<string>;
  const status = await navigator.permissions.query({
    name: "accelerometer" as PermissionName,
  });
  result.permission = [
    requestPermission.length,
    await requestPermission(),
    status.state,
  ];
  return result;
}

it("exposes sensors and device motion like Chromium on a phone", async () => {
  const expected = await page.evaluate(`(${probe.toString()})()`);
  const app = render(Counter);
  expect(await probe()).toEqual(expected);
  await app.destroy();
});
