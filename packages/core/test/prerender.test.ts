import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const PLACE = { latitude: 41.8919, longitude: -87.6051, accuracy: 15 };

async function wait(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 200));
}

async function until(isDone: () => boolean): Promise<void> {
  await new Promise<void>((resolve) => {
    const started = Date.now();
    const poll = (): void => {
      if (isDone() || Date.now() - started > 5000) resolve();
      else setTimeout(poll, 20);
    };
    poll();
  });
}

function isPrerendering(): boolean {
  return Reflect.get(document, "prerendering") === true;
}

async function outcome(run: () => unknown): Promise<string> {
  try {
    const value = await run();
    return `ok ${String(value)}`;
  } catch (error) {
    return `err ${error instanceof Error ? error.name : String(error)}`;
  }
}

it("prerenders hidden, answers or defers APIs as Chromium does, and activates in Chromium's order", async () => {
  const saved = new Map([["page", "old"]]);
  const app = render(Counter, { prerendering: true, localStorage: saved });
  app.permissions.set("geolocation", "granted");
  app.geolocation.position = PLACE;
  const log: Array<string> = [];
  const mark = (name: string): void => {
    log.push(name);
  };
  expect([
    isPrerendering(),
    document.visibilityState,
    document.hasFocus(),
  ]).toEqual([true, "hidden", false]);
  expect(window.open("/other")).toBeNull();
  expect(navigator.vibrate(10)).toBe(false);
  expect(
    await Promise.all([
      outcome(async () => navigator.clipboard.readText()),
      outcome(async () => navigator.clipboard.writeText("x")),
      outcome(async () => navigator.wakeLock.request("screen")),
      outcome(async () => navigator.share({ text: "x" })),
      outcome(async () => new Audio("data:audio/wav;base64,").play()),
    ]),
  ).toEqual([
    "err NotAllowedError",
    "err NotAllowedError",
    "err NotAllowedError",
    "err NotAllowedError",
    "err NotAllowedError",
  ]);
  document.addEventListener("visibilitychange", () => {
    mark(`visibilitychange ${document.visibilityState} ${isPrerendering()}`);
  });
  document.addEventListener("prerenderingchange", () => {
    const [entry] = performance.getEntriesByType("navigation") as Array<
      PerformanceEntry & { activationStart: number }
    >;
    mark(
      `prerenderingchange ${isPrerendering()} ${(entry?.activationStart ?? 0) > 0}`,
    );
  });
  addEventListener("focus", () => {
    mark("focus");
  });
  const frame = requestAnimationFrame(() => {
    mark("frame");
  });
  const canceled = requestAnimationFrame(() => {
    mark("canceled frame");
  });
  cancelAnimationFrame(canceled);
  expect(frame).toBeGreaterThan(0x40_00_00_00);
  navigator.geolocation.getCurrentPosition(() => {
    mark("position");
  });
  const watch = navigator.geolocation.watchPosition(() => {
    mark("watch");
  });
  expect(watch).toBeGreaterThan(0);
  void navigator.permissions.query({ name: "geolocation" }).then((status) => {
    mark(`permission ${status.state}`);
  });
  void navigator.locks.request("lock", () => {
    mark("lock");
  });
  const listener = new BroadcastChannel("news");
  listener.addEventListener("message", (event) => {
    mark(`broadcast ${String(event.data)}`);
  });
  const sender = new BroadcastChannel("news");
  sender.postMessage("hello");
  const worker = new Worker("data:text/javascript,postMessage(1)");
  worker.addEventListener("message", () => {
    mark("worker");
  });
  await wait();
  app.settle();
  expect(log).toEqual([]);
  expect(isPrerendering()).toBe(true);
  expect(localStorage.getItem("page")).toBe("old");
  saved.set("page", "new");
  app.activate();
  await until(() => log.length >= 10);
  app.settle();
  expect(log.slice(0, 2)).toEqual([
    "visibilitychange visible true",
    "prerenderingchange false true",
  ]);
  expect(log.indexOf("focus")).toBeGreaterThan(1);
  expect(new Set(log.slice(2))).toEqual(
    new Set([
      "focus",
      "frame",
      "position",
      "watch",
      "permission granted",
      "lock",
      "broadcast hello",
      "worker",
    ]),
  );
  expect(localStorage.getItem("page")).toBe("new");
  expect([document.visibilityState, document.hasFocus()]).toEqual([
    "visible",
    true,
  ]);
  navigator.geolocation.clearWatch(watch);
  listener.close();
  sender.close();
  worker.terminate();
  await app.destroy();
});
