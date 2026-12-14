import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
const tell = async (value) => { for (const client of await self.clients.matchAll({ includeUncontrolled: true })) client.postMessage(value); };
self.addEventListener("sync", (event) => {
  event.waitUntil(tell(["sync", event.tag, event.lastChance, event.constructor.name]).then(() => {
    if (event.tag === "fail") throw new Error("failed");
    if (event.tag === "hang") return new Promise(() => {});
  }));
});
self.addEventListener("periodicsync", (event) => {
  event.waitUntil(tell(["periodicsync", event.tag, event.constructor.name]));
});
self.addEventListener("message", async (event) => {
  const out = [];
  const attempt = async (run) => { try { return ["ok", await run()]; } catch (error) { return [error.name, error.message]; } };
  out.push([typeof SyncManager, typeof SyncEvent, typeof PeriodicSyncManager, typeof PeriodicSyncEvent, "onsync" in self, "onperiodicsync" in self, Object.getOwnPropertyNames(SyncEvent.prototype).sort().join(), Object.getOwnPropertyNames(PeriodicSyncEvent.prototype).sort().join()]);
  out.push(await attempt(() => new SyncEvent("sync")));
  out.push(await attempt(() => new SyncEvent("sync", {})));
  out.push(await attempt(() => { const made = new SyncEvent("sync", { tag: 5, lastChance: 1 }); return [made.tag, made.lastChance]; }));
  out.push(await attempt(() => { const made = new SyncEvent("sync", { tag: "t" }); return [made.tag, made.lastChance]; }));
  out.push(await attempt(() => new PeriodicSyncEvent("periodicsync")));
  out.push(await attempt(() => new PeriodicSyncEvent("periodicsync", {})));
  out.push(await attempt(() => new PeriodicSyncEvent("periodicsync", { tag: "p" }).tag));
  out.push(await attempt(() => self.registration.sync.register("from-worker")));
  event.source.postMessage(out);
});
`;

const server = createServer((request, response) => {
  const isWorker = (request.url ?? "/").startsWith("/sw.js");
  response.writeHead(200, {
    "content-type": isWorker ? "text/javascript" : "text/html",
  });
  response.end(isWorker ? WORKER : "<!doctype html><title>s</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(() => {
  server.close();
});

async function probe(): Promise<unknown> {
  const out: Array<unknown> = [];
  const log: Array<unknown> = [];
  const container = navigator.serviceWorker;
  container.addEventListener("message", (event) => {
    log.push(event.data);
  });
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      return ["ok", await run()];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const until = async (count: number): Promise<void> => {
    for (let index = 0; index < 200 && log.length < count; index++)
      await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const early = await container.register("/sw.js");
  const sync = (registration: ServiceWorkerRegistration) =>
    Reflect.get(registration, "sync") as {
      register: (...args: Array<unknown>) => Promise<void>;
      getTags: () => Promise<Array<string>>;
    };
  const periodic = (registration: ServiceWorkerRegistration) =>
    Reflect.get(registration, "periodicSync") as {
      register: (...args: Array<unknown>) => Promise<void>;
      unregister: (...args: Array<unknown>) => Promise<void>;
    };
  out.push(await attempt(async () => sync(early).register("early")));
  out.push(await attempt(async () => periodic(early).register("early")));
  const registration = await container.ready;
  if (container.controller == null)
    await new Promise((resolve) => {
      container.addEventListener("controllerchange", resolve, { once: true });
    });
  out.push(
    Object.getOwnPropertyNames(
      (Reflect.get(globalThis, "SyncManager") as { prototype: object })
        .prototype,
    )
      .sort()
      .join(","),
    Object.getOwnPropertyNames(
      (Reflect.get(globalThis, "PeriodicSyncManager") as { prototype: object })
        .prototype,
    )
      .sort()
      .join(","),
  );
  out.push(await attempt(async () => sync(registration).register()));
  out.push(await attempt(async () => sync(registration).register("a")));
  await until(1);
  out.push(await attempt(async () => sync(registration).register(5)));
  await until(2);
  out.push(await attempt(async () => sync(registration).register("fail")));
  await until(3);
  await new Promise((resolve) => setTimeout(resolve, 100));
  out.push(await attempt(async () => sync(registration).getTags()));
  out.push(await attempt(async () => periodic(registration).register()));
  out.push(await attempt(async () => periodic(registration).unregister()));
  out.push(
    await attempt(async () =>
      periodic(registration).register("q", { minInterval: -1 }),
    ),
  );
  out.push(
    await attempt(async () =>
      periodic(registration).register("q", { minInterval: NaN }),
    ),
  );
  out.push(
    await attempt(async () => periodic(registration).unregister("none")),
  );
  container.controller?.postMessage("go");
  await until(5);
  out.push(log);
  await registration.unregister();
  return out;
}

const chromiumResult: { value: unknown } = { value: null };

beforeAll(async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    await page.goto(`${origin}/`);
    chromiumResult.value = await page.evaluate(probe);
  } finally {
    await browser.close();
  }
}, 120_000);

it("registers one-shot syncs and fires sync events as Chromium does", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    expect(await probe()).toEqual(chromiumResult.value);
  } finally {
    await app.destroy();
  }
}, 60_000);

async function ready(): Promise<ServiceWorkerRegistration> {
  const container = navigator.serviceWorker;
  await container.register("/sw.js");
  const registration = await container.ready;
  if (container.controller == null)
    await new Promise((resolve) => {
      container.addEventListener("controllerchange", resolve, { once: true });
    });
  return registration;
}

function events(): Array<unknown> {
  const log: Array<unknown> = [];
  navigator.serviceWorker.addEventListener("message", (event) => {
    log.push(event.data);
  });
  return log;
}

type Managers = {
  sync: {
    register: (tag: string) => Promise<void>;
    getTags: () => Promise<Array<string>>;
  };
  periodicSync: {
    register: (tag: string, options?: object) => Promise<void>;
    getTags: () => Promise<Array<string>>;
    unregister: (tag: string) => Promise<void>;
  };
};

it("waits for the network, then retries a failing sync twice with Chromium's delays", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    const registration = (await ready()) as unknown as Managers;
    const log = events();
    app.setOnline(false);
    await registration.sync.register("offline");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([log, await registration.sync.getTags()]).toEqual([[], ["offline"]]);
    app.setOnline(true);
    await expect
      .poll(() => log)
      .toEqual([["sync", "offline", false, "SyncEvent"]]);
    expect(await registration.sync.getTags()).toEqual([]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await registration.sync.register("fail");
    await vi.waitFor(() => {
      expect(log).toHaveLength(2);
    });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    await vi.waitFor(() => {
      expect(log).toHaveLength(3);
    });
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000 - 1);
    expect(log).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(log).toHaveLength(4);
    });
    expect(log.slice(1)).toEqual([
      ["sync", "fail", false, "SyncEvent"],
      ["sync", "fail", false, "SyncEvent"],
      ["sync", "fail", true, "SyncEvent"],
    ]);
    await vi.waitFor(async () => {
      expect(await registration.sync.getTags()).toEqual([]);
    });
  } finally {
    vi.useRealTimers();
    await app.destroy();
  }
}, 60_000);

it("gives up on a sync event after three minutes and retries it", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    const registration = (await ready()) as unknown as Managers;
    const log = events();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await registration.sync.register("hang");
    await vi.waitFor(() => {
      expect(log).toHaveLength(1);
    });
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000 + 5 * 60 * 1000 - 1);
    expect(log).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(log).toEqual([
        ["sync", "hang", false, "SyncEvent"],
        ["sync", "hang", false, "SyncEvent"],
      ]);
    });
    expect(await registration.sync.getTags()).toEqual(["hang"]);
  } finally {
    vi.useRealTimers();
    await app.destroy();
  }
}, 60_000);

it("keeps periodic syncs and fires them no more often than every 12 hours", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    const registration = (await ready()) as unknown as Managers;
    const log = events();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await registration.periodicSync.register("daily", {
      minInterval: 24 * 60 * 60 * 1000,
    });
    await registration.periodicSync.register("often", { minInterval: 1000 });
    expect(await registration.periodicSync.getTags()).toEqual([
      "daily",
      "often",
    ]);
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    await vi.waitFor(() => {
      expect(log).toEqual([["periodicsync", "often", "PeriodicSyncEvent"]]);
    });
    await registration.periodicSync.unregister("often");
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    await vi.waitFor(() => {
      expect(log).toEqual([
        ["periodicsync", "often", "PeriodicSyncEvent"],
        ["periodicsync", "daily", "PeriodicSyncEvent"],
      ]);
    });
    expect(await registration.periodicSync.getTags()).toEqual(["daily"]);
  } finally {
    vi.useRealTimers();
    await app.destroy();
  }
}, 60_000);
