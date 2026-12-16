import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";
import { seeds, simulate } from "./simulate.ts";

type Reader = EventTarget & {
  activated: boolean;
  hasReading: boolean;
  timestamp: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
  quaternion: ReadonlyArray<number> | null;
  start: () => void;
  stop: () => void;
  populateMatrix: (target: Float64Array) => void;
};

function sensor(name: string, options?: object): Reader {
  const Type = Reflect.get(globalThis, name) as new (
    options?: object,
  ) => Reader;
  return new Type(options);
}

const SEEDS = seeds(50);

async function next(target: EventTarget, type: string): Promise<void> {
  await new Promise((resolve) => {
    target.addEventListener(type, resolve, { once: true });
  });
}

it("activates a sensor, rounds its readings, and fires reading only on change", async () =>
  simulate(SEEDS, async ({ until }) => {
    const app = render(Counter);
    app.sensors.available.add("accelerometer");
    const accelerometer = sensor("Accelerometer", { frequency: 500 });
    const events: Array<string> = [];
    accelerometer.addEventListener("activate", () => {
      events.push("activate");
    });
    accelerometer.addEventListener("reading", () => {
      events.push(
        `reading ${accelerometer.x} ${accelerometer.y} ${accelerometer.z}`,
      );
    });
    const activated = next(accelerometer, "activate");
    accelerometer.start();
    await until(activated);
    expect(app.sensors.running.get("accelerometer")).toBe(60);
    expect([accelerometer.activated, accelerometer.hasReading]).toEqual([
      true,
      false,
    ]);
    let reading = next(accelerometer, "reading");
    app.sensors.sample("accelerometer", [0.04, -9.8066, 0.25]);
    await until(reading);
    reading = next(accelerometer, "reading");
    app.sensors.sample("accelerometer", [0.01, -9.83, 0.27]);
    app.sensors.sample("accelerometer", [0.5, -9.83, 0.27]);
    await until(reading);
    expect(events).toEqual([
      "activate",
      "reading 0 -9.8 0.30000000000000004",
      "reading 0.5 -9.8 0.30000000000000004",
    ]);
    expect(typeof accelerometer.timestamp).toBe("number");
    accelerometer.stop();
    expect(app.sensors.running.has("accelerometer")).toBe(false);
    expect([accelerometer.activated, accelerometer.x]).toEqual([false, null]);
    await app.destroy();
  }));

it("reports a missing sensor and a denied permission as Chromium does", async () =>
  simulate(SEEDS, async ({ advance }) => {
    const app = render(Counter);
    const errors: Array<string> = [];
    const gyroscope = sensor("Gyroscope");
    gyroscope.addEventListener("error", (event) => {
      const { error } = event as Event & { error: DOMException };
      errors.push(`${error.name}: ${error.message}`);
    });
    gyroscope.start();
    await advance(20);
    app.sensors.available.add("gyroscope");
    app.permissions.set("gyroscope", "denied");
    gyroscope.start();
    await advance(20);
    expect(errors).toEqual([
      "NotReadableError: Could not connect to a sensor",
      "NotAllowedError: Permissions to access sensor are not granted",
    ]);
    expect(app.sensors.running.size).toBe(0);
    await app.destroy();
  }));

it("rounds orientation quaternions and fills rotation matrices", async () =>
  simulate(SEEDS, async ({ advance }) => {
    const app = render(Counter);
    app.sensors.available.add("absolute-orientation");
    const absolute = sensor("AbsoluteOrientationSensor");
    absolute.start();
    await advance(20);
    const half = Math.PI / 12;
    app.sensors.sample("absolute-orientation", [
      0,
      0,
      Math.sin(half),
      Math.cos(half),
    ]);
    await advance(120);
    const quaternion = absolute.quaternion ?? [];
    expect(Object.isFrozen(quaternion)).toBe(true);
    expect(absolute.quaternion).toBe(quaternion);
    expect(quaternion.map((value) => Number(value.toFixed(6)))).toEqual([
      0, 0, 0.258819, 0.965926,
    ]);
    const matrix = new Float64Array(16);
    absolute.populateMatrix(matrix);
    expect(Array.from(matrix, (value) => Number(value.toFixed(4)) + 0)).toEqual(
      [0.866, -0.5, 0, 0, 0.5, 0.866, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    );
    absolute.stop();
    await app.destroy();
  }));

it("fires deviceorientation from the relative sensor with Euler angles", async () =>
  simulate(SEEDS, async ({ advance }) => {
    const app = render(Counter);
    app.sensors.available.add("relative-orientation");
    const seen: Array<Array<unknown>> = [];
    const listener = (event: Event): void => {
      const { alpha, beta, gamma, absolute, isTrusted } =
        event as DeviceOrientationEvent;
      seen.push([alpha, beta, gamma, absolute, isTrusted]);
    };
    addEventListener("deviceorientation", listener);
    await advance(20);
    expect(app.sensors.running.get("relative-orientation")).toBe(60);
    const tilt = Math.PI / 12;
    app.sensors.sample("relative-orientation", [
      Math.sin(tilt),
      0,
      0,
      Math.cos(tilt),
    ]);
    app.sensors.sample("relative-orientation", [
      Math.sin(tilt + 0.0002),
      0,
      0,
      Math.cos(tilt + 0.0002),
    ]);
    const turn = Math.PI / 4;
    app.sensors.sample("relative-orientation", [
      0,
      0,
      Math.sin(turn),
      Math.cos(turn),
    ]);
    expect(seen).toEqual([
      [0, 30, 0, false, true],
      [90, 0, 0, false, true],
    ]);
    app.setHidden(true);
    expect(app.sensors.running.size).toBe(0);
    app.setHidden(false);
    await advance(20);
    expect(app.sensors.running.get("relative-orientation")).toBe(60);
    removeEventListener("deviceorientation", listener);
    expect(app.sensors.running.size).toBe(0);
    await app.destroy();
  }));

it("fires devicemotion at the pump interval with rotation in degrees", async () =>
  simulate(SEEDS, async ({ advance }) => {
    const app = render(Counter);
    for (const kind of [
      "accelerometer",
      "linear-acceleration",
      "gyroscope",
    ] as const)
      app.sensors.available.add(kind);
    const seen: Array<Array<unknown>> = [];
    const listener = (event: Event): void => {
      const motion = event as DeviceMotionEvent;
      seen.push([
        motion.acceleration?.z,
        motion.accelerationIncludingGravity?.z,
        motion.rotationRate?.alpha,
        motion.rotationRate?.gamma,
        motion.interval,
      ]);
    };
    addEventListener("devicemotion", listener);
    await advance(20);
    expect([...app.sensors.running.values()]).toEqual([60, 60, 60]);
    app.sensors.sample("accelerometer", [0, 0, 9.81]);
    app.sensors.sample("linear-acceleration", [0, 0, 0.04]);
    app.sensors.sample("gyroscope", [Math.PI / 2, 0, -Math.PI]);
    await advance(60);
    removeEventListener("devicemotion", listener);
    expect(seen.length).toBeGreaterThan(0);
    const [first] = seen;
    expect(first?.slice(0, 2)).toEqual([0, 9.8]);
    expect(Number((first?.[2] as number).toFixed(6))).toBe(90);
    expect(Number((first?.[3] as number).toFixed(6))).toBe(-180);
    expect(first?.[4]).toBe(16);
    expect(app.sensors.running.size).toBe(0);
    await app.destroy();
  }));
