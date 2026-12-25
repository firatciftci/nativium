import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import process from "node:process";
import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Host } from "#host";
import type { DataStore } from "#web/data-store";
import { HeadlessData } from "#headless-data";
import { HeadlessWeb } from "#headless-web";
import { createCacheStorage } from "#web/caches";
import * as web from "#web/fetch";
import { hostDataStore } from "#web/storage";
import { launch } from "@nativium/core/headless";
import { cacheOrder } from "./fixtures/cache-order.ts";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await sharedChromium();

beforeEach(() => {
  vi.stubGlobal("Request", web.Request);
  vi.stubGlobal("Response", web.Response);
  vi.stubGlobal("Headers", web.Headers);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  server.close();
  await browser.close();
});

async function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function answeringInReverse(store: DataStore): DataStore {
  let delay = 0;
  let pending = 0;
  const late = async <T>(answer: Promise<T>): Promise<T> => {
    delay = pending === 0 ? 24 : delay / 2;
    pending += 1;
    const [value] = await Promise.all([answer, pause(delay)]);
    pending -= 1;
    return value;
  };
  return {
    ...store,
    readRanges: async (...args) => late(store.readRanges(...args)),
    read: async (...args) => late(store.read(...args)),
    write: async (...args) => late(store.write(...args)),
  };
}

function stubCaches(store: DataStore): CacheStorage {
  vi.stubGlobal("caches", createCacheStorage(store));
  return globalThis.caches;
}

function openStore(data: HeadlessData): DataStore {
  const host: Host = { apply: () => {} };
  new HeadlessWeb(undefined, data).serve(host);
  const store = hostDataStore(base);
  if (store == null) throw new Error("no store");
  return store;
}

async function chromiumOrder(): Promise<unknown> {
  const page = await browser.newPage();
  await page.goto(`${base}/`);
  const expected = await page.evaluate(cacheOrder, base);
  await page.close();
  return expected;
}

it("gives Cache Storage calls that aren't awaited the order Chromium does", async () => {
  const data = new HeadlessData();
  const relaunch = (): void => {
    stubCaches(answeringInReverse(openStore(data)));
  };
  relaunch();
  vi.stubGlobal("relaunch", relaunch);
  expect(await cacheOrder(base)).toEqual(await chromiumOrder());
}, 30_000);

it("gives them the same order in a worker", async () => {
  vi.unstubAllGlobals();
  const app = launch(Counter);
  const worker = new Worker(
    new URL("fixtures/cache-order.worker.ts", import.meta.url),
    { type: "module" },
  );
  const inWorker = await new Promise((resolve, reject) => {
    worker.addEventListener("message", (event) => {
      resolve(event.data);
    });
    worker.addEventListener("error", (event) => {
      reject(new Error(event.message));
    });
    worker.postMessage(base);
  });
  worker.terminate();
  await app.destroy();
  expect(inWorker).toEqual(await chromiumOrder());
}, 30_000);

it("has sent every write to the host by the time the page goes", async () => {
  const data = new HeadlessData();
  const store = openStore(data);
  let isGone = false;
  const slow: DataStore = {
    ...store,
    write: async (...args) => {
      if (isGone) return new Promise(() => {});
      await Promise.all([store.write(...args), pause(3)]);
    },
  };
  const caches = stubCaches(slow);
  const cache = await caches.open("order");
  for (let index = 0; index < 50; index++)
    void cache.put(`${base}/${index % 40}`, new Response(String(index)));
  await pause(0);
  void cache.delete(`${base}/39`);
  isGone = true;
  const again = await stubCaches(openStore(data)).open("order");
  const all = await again.matchAll();
  const texts = await Promise.all(all.map(async (found) => found.text()));
  const kept = Array.from({ length: 40 }, (_, index) => String(index + 10));
  expect(texts).toEqual(kept.filter((text) => text !== "39"));
});

it("keeps no response alive after a match", async () => {
  const cache = await stubCaches(openStore(new HeadlessData())).open("order");
  const url = `${base}/large`;
  await cache.put(url, new Response(new Uint8Array(1 << 20)));
  v8.setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const size = async (): Promise<number> => {
    for (let round = 0; round < 3; round++) {
      await pause(20);
      collect();
    }
    return process.memoryUsage().arrayBuffers;
  };
  const before = await size();
  for (let index = 0; index < 50; index++) await cache.match(url);
  expect((await size()) - before).toBeLessThan(10 << 20);
});

it("deletes a cache whose list can't be read, and reads the list again after a failure", async () => {
  const data = new HeadlessData();
  const store = openStore(data);
  const url = `${base}/item`;
  const first = await stubCaches(store).open("order");
  await first.put(url, new Response("first"));
  let isUnreadable = true;
  const caches = stubCaches({
    ...store,
    read: async (...args) => {
      const entries = await store.read(...args);
      if (isUnreadable && args[0][0] === 0x11)
        throw new Error("the disk can't be read");
      return entries;
    },
  });
  await expect(caches.open("order")).rejects.toThrow("the disk can't be read");
  isUnreadable = false;
  const found = await caches.match(url);
  expect(await found?.text()).toBe("first");
  const damaged = stubCaches({
    ...store,
    read: async (...args) => {
      if (args[0][0] === 0x11) throw new Error("the disk can't be read");
      return store.read(...args);
    },
  });
  expect(await damaged.delete("order")).toBe(true);
  expect(await damaged.keys()).toEqual([]);
});

it("leaves nothing on the disk when a cache is deleted while its list is read, also when the page goes in between", async () => {
  const data = new HeadlessData();
  const store = openStore(data);
  const url = `${base}/item`;
  const kinds = async (): Promise<Array<number | undefined>> => {
    const entries = await store.read(Uint8Array.of(0x10), Uint8Array.of(0x20));
    return entries.map(([key]) => key[0]);
  };
  const deleteWhileLoading = async (from: DataStore): Promise<void> => {
    const cache = await stubCaches(store).open("order");
    await cache.put(url, new Response("older"));
    const caches = stubCaches(from);
    const found = caches.match(url);
    const deleted = caches.delete("order");
    const response = await found;
    expect(await response?.text()).toBe("older");
    await Promise.race([deleted, pause(50)]);
  };
  await deleteWhileLoading(answeringInReverse(store));
  expect(await kinds()).toEqual([]);

  const leave = async (): Promise<void> => {
    let writes = 0;
    await deleteWhileLoading({
      ...store,
      write: async (...args) => {
        writes += 1;
        if (writes > 1) return new Promise(() => {});
        await store.write(...args);
      },
    });
    expect(await kinds()).toEqual([0x12, 0x13]);
  };
  await leave();
  expect(await stubCaches(store).keys()).toEqual([]);
  expect(await kinds()).toEqual([]);

  await leave();
  const reopened = await stubCaches(store).open("order");
  await reopened.put(url, new Response("newer"));
  expect(await kinds()).toEqual([0x10, 0x11, 0x12]);

  let reads = 0;
  const readOnly: DataStore = {
    ...store,
    readRanges: async (...args) => {
      reads += 1;
      return store.readRanges(...args);
    },
    read: async () => {
      throw new Error("a second read");
    },
    write: async () => {
      throw new Error("a write");
    },
  };
  expect(await stubCaches(readOnly).keys()).toEqual(["order"]);
  expect(reads).toBe(1);
});

it("keeps what another engine stored in a cache that this one opens later", async () => {
  const store = openStore(new HeadlessData());
  const url = `${base}/item`;
  const first = stubCaches(store);
  expect(await first.keys()).toEqual([]);
  const filled = await stubCaches(store).open("v2");
  await filled.put(url, new Response("stored"));
  const opened = await first.open("v2");
  for (const cache of [opened, await stubCaches(store).open("v2")]) {
    const found = await cache.match(url);
    expect(await found?.text()).toBe("stored");
  }
});

it("keeps what later calls stored when a write before them fails", async () => {
  const data = new HeadlessData();
  const store = openStore(data);
  let failures = 0;
  const failing: DataStore = {
    ...store,
    write: async (...args) => {
      if (failures > 0) {
        failures -= 1;
        await new Promise((resolve) => {
          setTimeout(resolve, 5);
        });
        throw new Error("the disk is full");
      }
      await store.write(...args);
    },
  };
  const caches = stubCaches(failing);
  const url = `${base}/item`;
  const cache = await caches.open("order");
  await cache.put(url, new Response("first"));
  failures = 1;
  const failed = expect(cache.put(url, new Response("second"))).rejects.toThrow(
    "the disk is full",
  );
  await Promise.all([
    failed,
    cache.put(url, new Response("third")),
    cache.put(`${url}/other`, new Response("other")),
  ]);
  for (const storage of [caches, stubCaches(openStore(data))]) {
    const again = await storage.open("order");
    const all = await again.matchAll();
    const texts = await Promise.all(all.map(async (found) => found.text()));
    expect(texts).toEqual(["third", "other"]);
  }
  failures = 1;
  await expect(caches.open("new")).rejects.toThrow("the disk is full");
  expect(await caches.has("new")).toBe(false);
  failures = 2;
  await Promise.all([
    expect(caches.open("new")).rejects.toThrow("the disk is full"),
    expect(caches.delete("new")).rejects.toThrow("the disk is full"),
  ]);
  expect(await caches.has("new")).toBe(false);
  await caches.open("new");
  expect(await caches.has("new")).toBe(true);
  failures = 1;
  await expect(caches.delete("order")).rejects.toThrow("the disk is full");
  const kept = await caches.match(url);
  expect(await kept?.text()).toBe("third");
});
