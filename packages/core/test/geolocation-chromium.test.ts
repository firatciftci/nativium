import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const PLACE = { latitude: 41.8919, longitude: -87.6051, accuracy: 15 };
const browser = await chromium.connect(inject("chromium"));

async function open(
  options: Record<string, unknown>,
): Promise<Awaited<ReturnType<typeof browser.newPage>>> {
  const page = await browser.newPage({ ...PHONE, ...options });
  await page.route(`${ORIGIN}**`, async (route) =>
    route.fulfill({
      body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
      contentType: "text/html",
    }),
  );
  await page.goto(ORIGIN);
  return page;
}

const prompting = await open({});
const granted = await open({
  geolocation: PLACE,
  permissions: ["geolocation"],
});

afterAll(async () => {
  await browser.close();
});

async function shapes(): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  const global = (name: string): new (...args: Array<unknown>) => object =>
    Reflect.get(globalThis, name) as new (...args: Array<unknown>) => object;
  const own = (target: object): Array<string> =>
    Object.getOwnPropertyNames(target).toSorted((a, b) => a.localeCompare(b));
  const names = [
    "Geolocation",
    "GeolocationCoordinates",
    "GeolocationPosition",
    "GeolocationPositionError",
  ];
  result.shapes = names.map((name): Array<unknown> => {
    const type = global(name) as (new (...args: Array<unknown>) => object) & {
      prototype: object;
    };
    let error = "";
    try {
      Reflect.construct(type, []);
    } catch (error_) {
      error = (error_ as Error).message;
    }
    return [name, type.length, own(type), own(type.prototype), error];
  });
  const { geolocation } = navigator;
  result.navigator = [
    Object.prototype.toString.call(geolocation),
    geolocation === navigator.geolocation,
    "geolocation" in Navigator.prototype,
    geolocation.getCurrentPosition.length,
    geolocation.watchPosition.length,
    geolocation.clearWatch.length,
  ];
  const errors: Array<unknown> = [];
  const attempt = (body: () => unknown): void => {
    try {
      errors.push(["ok", body() ?? "undefined"]);
    } catch (error) {
      errors.push([(error as Error).name, (error as Error).message]);
    }
  };
  const call = (method: string, args: Array<unknown>): unknown =>
    Reflect.apply(
      Reflect.get(geolocation, method) as (...rest: Array<unknown>) => unknown,
      geolocation,
      args,
    );
  const noop: unknown = Function.prototype;
  for (const method of ["getCurrentPosition", "watchPosition"]) {
    attempt(() => call(method, []));
    attempt(() => call(method, [1]));
    attempt(() => call(method, [{}]));
    attempt(() => call(method, [noop, 1]));
    attempt(() => call(method, [noop, {}]));
    attempt(() => call(method, [noop, null, 1]));
    attempt(() => call(method, [noop, null, "x"]));
    attempt(() => call(method, [noop, null, { timeout: Symbol("t") }]));
    attempt(() => call(method, [noop, null, { maximumAge: 10n }]));
  }
  attempt(() => call("clearWatch", []));
  attempt(() => call("clearWatch", ["x"]));
  attempt(() =>
    Reflect.apply(
      Reflect.get(Geolocation.prototype, "clearWatch") as () => void,
      {},
      [1],
    ),
  );
  result.errors = errors;
  const reads: Array<string> = [];
  const options = new Proxy(
    {},
    {
      get: (_, key) => {
        reads.push(String(key));
      },
    },
  );
  call("clearWatch", [call("watchPosition", [noop, null, options])]);
  result.reads = reads;
  return result;
}

async function denied(): Promise<Record<string, unknown>> {
  const { geolocation } = navigator;
  const seen: Array<unknown> = [];
  const describe = (error: GeolocationPositionError): Array<unknown> => [
    error.code,
    error.message,
    Object.prototype.toString.call(error),
    error.PERMISSION_DENIED,
    error.TIMEOUT,
  ];
  geolocation.getCurrentPosition(
    () => {
      seen.push("success");
    },
    (error) => {
      seen.push(["zero", ...describe(error)]);
    },
    { timeout: 0 },
  );
  const end = performance.now() + 50;
  while (performance.now() < end);
  geolocation.getCurrentPosition(
    () => {
      seen.push("success");
    },
    (error) => {
      seen.push(["one", ...describe(error)]);
    },
  );
  const id = geolocation.watchPosition(
    () => {
      seen.push("success");
    },
    (error) => {
      seen.push(["watch", ...describe(error)]);
    },
  );
  const second = geolocation.watchPosition(() => {
    seen.push("success");
  });
  seen.push(["sync", id > 0, second - id]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  geolocation.clearWatch(id);
  geolocation.clearWatch(second);
  return { seen };
}

async function located(): Promise<Record<string, unknown>> {
  const { geolocation } = navigator;
  const first = await new Promise<GeolocationPosition>((resolve, reject) => {
    geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
    });
  });
  const { coords } = first;
  const cached = await new Promise<GeolocationPosition>((resolve, reject) => {
    geolocation.getCurrentPosition(resolve, reject, { maximumAge: 60_000 });
  });
  const watched: Array<GeolocationPosition> = [];
  const id = geolocation.watchPosition((position) => {
    watched.push(position);
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  geolocation.clearWatch(id);
  const json = first.toJSON() as { timestamp: unknown };
  return {
    coords: [
      coords.latitude,
      coords.longitude,
      coords.accuracy,
      coords.altitude,
      coords.altitudeAccuracy,
      coords.heading,
      coords.speed,
      Object.prototype.toString.call(first),
      Object.prototype.toString.call(coords),
      first.coords === coords,
    ],
    timestamp: [
      Number.isSafeInteger(first.timestamp),
      Math.abs(Date.now() - first.timestamp) < 5000,
    ],
    json: [Object.keys(json), JSON.stringify(coords)],
    cached: cached === first,
    watched: watched.length > 0,
  };
}

it("exposes Geolocation like Chromium on a phone", async () => {
  const expected = await prompting.evaluate(`(${shapes.toString()})()`);
  const app = launch(Counter);
  expect(await shapes()).toEqual(expected);
  await app.destroy();
});

it("reports a refused permission and a zero timeout like Chromium", async () => {
  const refusing = await open({});
  const expected = await refusing.evaluate(`(${denied.toString()})()`);
  const app = launch(Counter);
  app.permissions.set("geolocation", "denied");
  expect(await denied()).toEqual(expected);
  await app.destroy();
});

it("reports positions like Chromium", async () => {
  const expected = await granted.evaluate(`(${located.toString()})()`);
  const app = launch(Counter);
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = PLACE;
  expect(await located()).toEqual(expected);
  await app.destroy();
});
