import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { createServer } from "node:http";
import { afterAll, expect, it } from "vitest";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.svelte";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
const tell = async (value) => { for (const client of await self.clients.matchAll({ includeUncontrolled: true })) client.postMessage(value); };
const brief = (item) => [item.name, item.value, item.domain, item.path, item.expires == null ? null : typeof item.expires, item.sameSite];
self.addEventListener("cookiechange", (event) => {
  event.waitUntil(tell(["cookiechange", event.constructor.name, event.changed.map(brief), event.deleted.map(brief), typeof event.waitUntil]));
});
self.addEventListener("message", async (event) => {
  const out = [];
  const attempt = async (run) => { try { const value = await run(); return ["ok", value === undefined ? "undefined" : value]; } catch (error) { return [error.name, error.message]; } };
  out.push([typeof cookieStore, String(cookieStore), "oncookiechange" in self, typeof ExtendableCookieChangeEvent, Object.getOwnPropertyNames(ExtendableCookieChangeEvent.prototype).sort().join(), Object.getPrototypeOf(ExtendableCookieChangeEvent).name, ExtendableCookieChangeEvent.length, typeof CookieStoreManager, typeof CookieChangeEvent, String(self.registration.cookies)]);
  out.push(await attempt(() => { const made = new ExtendableCookieChangeEvent("cookiechange", { changed: [{ name: "a" }] }); return [made.changed, made.deleted, Object.isFrozen(made.changed)]; }));
  out.push(await attempt(() => new ExtendableCookieChangeEvent()));
  out.push(await attempt(() => new ExtendableCookieChangeEvent("x", { deleted: 5 })));
  out.push(await attempt(async () => (await cookieStore.getAll()).map(brief)));
  out.push(await attempt(() => cookieStore.set("w", "1")));
  out.push(await attempt(async () => brief(await cookieStore.get("w"))));
  out.push(await attempt(() => cookieStore.get({ url: "/dir/" })));
  out.push(await attempt(() => cookieStore.getAll({ url: self.registration.scope })));
  out.push(await attempt(() => cookieStore.set({ name: "z", value: "1", domain: "other.test" })));
  out.push(await attempt(() => cookieStore.delete("w")));
  out.push(await attempt(() => self.registration.cookies.getSubscriptions()));
  out.push(await attempt(() => self.registration.cookies.subscribe([{ name: "v", url: "/elsewhere/" }])));
  await new Promise((resolve) => setTimeout(resolve, 200));
  event.source.postMessage(["worker", out]);
});
`;

const server = createServer((request, response) => {
  if ((request.url ?? "/").startsWith("/dir/sw.js")) {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
  } else {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>c</title>");
  }
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await sharedChromium({ channel: "chromium" });

afterAll(async () => {
  server.close();
  await browser.close();
});

async function probe(): Promise<unknown> {
  type Manager = {
    getSubscriptions: () => Promise<unknown>;
    subscribe: (...args: Array<unknown>) => Promise<void>;
    unsubscribe: (...args: Array<unknown>) => Promise<void>;
  };
  type Store = {
    set: (...args: Array<unknown>) => Promise<void>;
    delete: (...args: Array<unknown>) => Promise<void>;
  };
  const out: Array<unknown> = [];
  const log: Array<unknown> = [];
  const container = navigator.serviceWorker;
  const store = Reflect.get(globalThis, "cookieStore") as Store;
  container.addEventListener("message", (event) => {
    log.push(event.data);
  });
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      const value: unknown = await run();
      return ["ok", value === undefined ? "undefined" : value];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const until = async (count: number): Promise<void> => {
    for (let index = 0; index < 500 && log.length < count; index++)
      await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const strip = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value).replaceAll(location.origin, ""),
    ) as unknown;
  const cookieInterface = Reflect.get(globalThis, "CookieStoreManager") as {
    prototype: object;
    length: number;
  };
  out.push([
    Object.getOwnPropertyNames(cookieInterface.prototype).sort().join(","),
    cookieInterface.length,
    typeof Reflect.get(globalThis, "ExtendableCookieChangeEvent"),
  ]);
  const registration = await container.register("/dir/sw.js", {
    scope: "/dir/",
  });
  await container.ready;
  const manager = Reflect.get(registration, "cookies") as Manager;
  out.push([manager === Reflect.get(registration, "cookies"), String(manager)]);
  for (const run of [
    async () => manager.getSubscriptions(),
    async () => manager.subscribe([{ name: "a", url: "/dir/" }]),
    async () => manager.subscribe([{ name: "b" }]),
    async () => manager.subscribe([{ url: "/dir/x" }]),
    async () => manager.subscribe([{ name: "c", url: "/other/" }]),
    async () =>
      manager.subscribe([{ name: "c", url: "https://other.test/dir/" }]),
    async () => manager.subscribe([]),
    async () => Reflect.apply(manager.subscribe, manager, []),
    async () => manager.subscribe({}),
    async () => manager.subscribe(5),
    async () => manager.subscribe([{ name: "a", url: "/dir/" }]),
    async () => manager.subscribe([5]),
    async () => manager.getSubscriptions(),
    async () => manager.unsubscribe([{ name: "a", url: "/dir/" }]),
    async () => manager.unsubscribe([{ name: "zz" }]),
    async () => manager.unsubscribe([{ name: "c", url: "/other/" }]),
    async () => Reflect.apply(manager.unsubscribe, manager, []),
    async () => manager.getSubscriptions(),
    async () => Reflect.apply(manager.getSubscriptions, {}, []),
    (): unknown =>
      Reflect.construct(
        cookieInterface as unknown as () => void,
        [],
      ) as unknown,
  ])
    out.push(strip(await attempt(run)));
  await manager.subscribe([{ name: "s" }, { name: "t", url: "/dir/" }]);
  await store.set("s", "1");
  await store.set({ name: "t", value: "2", path: "/dir/" });
  await store.set({ name: "q", value: "9", path: "/other/" });
  Reflect.set(document, "cookie", "u=3");
  await store.delete("s");
  await until(5);
  out.push(log.splice(0));
  registration.active?.postMessage("probe");
  await until(3);
  out.push(strip(log.splice(0)));
  out.push(strip(await manager.getSubscriptions()));
  await store.delete({ name: "t", path: "/dir/" });
  await store.delete({ name: "q", path: "/other/" });
  Reflect.set(document, "cookie", "u=; max-age=0");
  await registration.unregister();
  return out;
}

it("subscribes a service worker to cookie changes and fires cookiechange as Chromium does", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/dir/page`);
  const expected = await page.evaluate(probe);
  await context.close();
  const app = render(Counter, { url: `${origin}/dir/page` });
  try {
    expect(await probe()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 60_000);
