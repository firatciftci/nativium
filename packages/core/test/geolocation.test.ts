import { expect, it, vi } from "vitest";
import { render } from "@sveltenative/core/headless";
import Counter from "./fixtures/Counter.svelte";

const PLACE = { latitude: 41.8919, longitude: -87.6051, accuracy: 15 };

it("asks for permission once and stops when nothing listens", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = PLACE;
  const seen: Array<unknown> = [];
  let id = 0;
  await new Promise<void>((resolve) => {
    id = navigator.geolocation.watchPosition(
      (position) => {
        seen.push([position.coords.latitude, position.coords.speed]);
        resolve();
      },
      null,
      { enableHighAccuracy: true },
    );
  });
  expect(app.geolocation.isRunning).toBe(true);
  expect(app.geolocation.isHighAccuracy).toBe(true);
  app.geolocation.move({ latitude: 1, longitude: 2, speed: -1, heading: 400 });
  app.geolocation.move({ latitude: 91, longitude: 2 });
  expect(seen).toEqual([
    [41.8919, null],
    [1, null],
  ]);
  navigator.geolocation.clearWatch(id);
  expect(app.geolocation.isRunning).toBe(false);
  await app.destroy();
});

it("keeps a watch through a timeout and an unavailable position", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "granted");
  const seen: Array<unknown> = [];
  let id = 0;
  await new Promise<void>((resolve) => {
    id = navigator.geolocation.watchPosition(
      () => {
        seen.push("position");
      },
      (error) => {
        seen.push([error.code, error.message]);
        resolve();
      },
      { timeout: 50 },
    );
  });
  app.geolocation.fail("Position unavailable");
  app.geolocation.move(PLACE);
  expect(seen).toEqual([
    [3, "Timeout expired"],
    [2, "Position unavailable"],
    "position",
  ]);
  navigator.geolocation.clearWatch(id);
  await app.destroy();
});

async function current(maximumAge: number): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge });
  });
}

it("answers from the last position within maximumAge", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = { ...PLACE, timestamp: Date.now() - 10_000 };
  const first = await current(0);
  expect(app.geolocation.isRunning).toBe(false);
  expect(await current(60_000)).toBe(first);
  expect(app.geolocation.isRunning).toBe(false);
  app.geolocation.position = { ...PLACE, latitude: 3 };
  const fresh = await current(5000);
  expect(fresh).not.toBe(first);
  expect(fresh.coords.latitude).toBe(3);
  await app.destroy();
});

it("pauses timers and updates while the page is hidden", async () => {
  const app = render(Counter);
  app.permissions.set("geolocation", "granted");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const seen: Array<unknown> = [];
    navigator.geolocation.getCurrentPosition(
      () => {
        seen.push("position");
      },
      (error) => {
        seen.push(error.code);
      },
      { timeout: 100 },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(app.geolocation.isRunning).toBe(true);
    app.setHidden(true);
    expect(app.geolocation.isRunning).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(seen).toEqual([]);
    app.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.geolocation.isRunning).toBe(true);
    app.geolocation.move(PLACE);
    expect(seen).toEqual(["position"]);
    expect(app.geolocation.isRunning).toBe(false);
  } finally {
    vi.useRealTimers();
  }
  await app.destroy();
});

it("fails every request when the user refuses", async () => {
  const app = render(Counter);
  const seen: Array<unknown> = [];
  await new Promise<void>((resolve) => {
    navigator.geolocation.watchPosition(
      () => {
        seen.push("position");
      },
      (error) => {
        seen.push([error.code, error.message]);
        resolve();
      },
    );
  });
  expect(app.permissions.prompted).toEqual(["geolocation"]);
  expect(seen).toEqual([[1, "User denied Geolocation"]]);
  expect(app.geolocation.isRunning).toBe(false);
  await app.destroy();
});
