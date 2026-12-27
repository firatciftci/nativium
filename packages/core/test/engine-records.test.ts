import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NotificationToShow } from "#web/notification-objects";
import { nativeHost } from "#connection";
import { startBackgroundFetch } from "#web/background-fetch";
import { subscribeCookies } from "#web/cookie-subscriptions";
import { RECORDS_RETRY_DELAY } from "#web/engine-records";
import {
  closeNotification,
  listNotifications,
  showNotification,
} from "#web/notifications";
import { isUnsubscribed, pushSubscription, subscribePush } from "#web/push";
import { installServiceWorkers } from "#web/service-workers";
import { registerSync } from "#web/sync";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/javascript" });
  response.end("");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const EARLIER = `${origin}/earlier/`;
const LATER = `${origin}/later/`;
const FAR = 8_000_000_000_000;

const FETCH = {
  key: "earlier",
  scope: EARLIER,
  id: "earlier",
  uploadTotal: 0,
  uploaded: 0,
  downloadTotal: 0,
  downloaded: 0,
  result: "",
  failureReason: "",
  recordsAvailable: true,
  requests: [],
  title: "",
  icon: "",
  state: null,
  isDispatched: false,
};

const NOTIFICATION: NotificationToShow = {
  id: "",
  scope: "",
  title: "later",
  dir: "auto",
  lang: "",
  body: "",
  tag: "",
  icon: "",
  image: "",
  badge: "",
  vibrate: [],
  timestamp: 0,
  requireInteraction: false,
  silent: null,
  renotify: false,
  showTrigger: null,
  data: new Uint8Array(),
  actions: [],
  shown: { icon: "", image: "", badge: "", actions: [] },
};

const SUBSCRIPTION = { userVisibleOnly: true, key: new Uint8Array(65).fill(4) };

async function startFetch(id: string): Promise<unknown> {
  return startBackgroundFetch(
    LATER,
    id,
    [{ url: `${origin}/file`, method: "GET", headers: [], body: null }],
    { title: null, icons: [], downloadTotal: 0 },
  );
}

const cache = {
  values: new Map<string, string>(),
  isFailing: false,
  isNewer: false,
  loads: 0,
};
const NEWER = new DOMException("a newer format", "NotSupportedError");
const running: { app: ReturnType<typeof launch> | null } = { app: null };

beforeEach(() => {
  cache.values.clear();
  cache.isFailing = false;
  cache.isNewer = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = launch(Counter, { url: `${origin}/` });
  running.app = app;
  app.permissions.set("notifications", "granted");
  app.setOnline(false);
  const host = nativeHost();
  if (host == null) throw new Error("no host");
  host.cache = {
    load: () => {
      cache.loads += 1;
      if (cache.isNewer) throw NEWER;
      if (cache.isFailing) throw new Error("disk I/O error");
      return JSON.stringify(Object.fromEntries(cache.values));
    },
    set: (key, value) => {
      if (value == null) cache.values.delete(key);
      else cache.values.set(key, value);
    },
    swap: (key, from, to) => {
      if ((cache.values.get(key) ?? null) !== from) return false;
      if (to == null) cache.values.delete(key);
      else cache.values.set(key, to);
      return true;
    },
    clear: () => {
      cache.values.clear();
    },
  };
});

afterEach(async () => {
  vi.useRealTimers();
  await running.app?.destroy();
  vi.restoreAllMocks();
});

afterAll(() => {
  server.close();
});

const stores: Array<{
  name: string;
  key: string;
  earlier: Lists;
  add: () => Promise<unknown>;
  change: () => Promise<unknown>;
  failure: { name: string; message: string };
}> = [
  {
    name: "service workers",
    key: "nativium:service-workers",
    earlier: [
      {
        scope: EARLIER,
        updateViaCache: "imports",
        scriptURL: `${origin}/earlier/sw.js`,
        type: "classic",
        preload: { enabled: false, headerValue: "true" },
      },
    ],
    add: async () => {
      await navigator.serviceWorker.register("/later/sw.js");
      await vi.waitFor(() => {
        expect(cache.values.get("nativium:service-workers")).toContain(LATER);
      });
    },
    change: async () => {
      const later = await navigator.serviceWorker.getRegistration("/later/");
      await later?.navigationPreload.enable();
    },
    failure: {
      name: "UnknownError",
      message: `Failed to register a ServiceWorker for scope ('${LATER}') with script ('${LATER}sw.js'): Storage data corrupted`,
    },
  },
  {
    name: "background syncs",
    key: "nativium:sync",
    earlier: {
      oneShot: [{ scope: EARLIER, tag: "a", attempts: 0, next: FAR }],
      periodic: [{ scope: EARLIER, tag: "b", minInterval: 0, next: FAR }],
    },
    add: async () => registerSync(LATER, "c"),
    change: async () => registerSync(LATER, "d"),
    failure: { name: "UnknownError", message: "Background Sync is disabled." },
  },
  {
    name: "push subscriptions",
    key: "nativium:push",
    earlier: [
      {
        id: "earlier",
        scope: EARLIER,
        endpoint: "apns:token",
        key: "",
        p256dh: "",
        auth: "",
        privateKey: {},
      },
    ],
    add: async () => subscribePush(LATER, SUBSCRIPTION, false, () => true),
    change: async () => isUnsubscribed(LATER),
    failure: {
      name: "AbortError",
      message: "Registration failed - storage error",
    },
  },
  {
    name: "notifications",
    key: "nativium:notifications",
    earlier: [{ id: "earlier", key: "earlier", scope: EARLIER, tag: "" }],
    add: async () => showNotification(LATER, NOTIFICATION),
    change: async () => showNotification(LATER, NOTIFICATION),
    failure: {
      name: "UnknownError",
      message: "Notification data could not be persisted.",
    },
  },
  {
    name: "cookie subscriptions",
    key: "nativium:cookie-subscriptions",
    earlier: { [EARLIER]: [{ url: EARLIER }] },
    add: async () => subscribeCookies(LATER, [{ url: LATER }]),
    change: async () => subscribeCookies(LATER, [{ url: `${LATER}more/` }]),
    failure: {
      name: "UnknownError",
      message: "An unknown error occurred while subscribing to cookie changes.",
    },
  },
  {
    name: "background fetches",
    key: "nativium:background-fetch",
    earlier: [FETCH],
    add: async () => startFetch("later"),
    change: async () => startFetch("more"),
    failure: {
      name: "TypeError",
      message: "Failed to store registration due to I/O error.",
    },
  },
];

it.each(stores)(
  "keeps the earlier $name when they can't be read, and adds to them once they can",
  async ({ key, earlier, add, failure }) => {
    const text = JSON.stringify(earlier);
    cache.values.set(key, text);
    cache.isFailing = true;
    installServiceWorkers();
    await expect(add()).rejects.toMatchObject(failure);
    expect(cache.values.get(key)).toBe(text);
    cache.isFailing = false;
    await add();
    expect(cache.values.get(key)).toContain(EARLIER);
    expect(cache.values.get(key)).toContain(LATER);
  },
);

it("leaves the records of a newer format alone, and says so once", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const { key, earlier } of stores)
    cache.values.set(key, JSON.stringify(earlier));
  const before = new Map(cache.values);
  cache.isNewer = true;
  installServiceWorkers();
  for (const { add, failure } of stores)
    await expect(add()).rejects.toMatchObject(failure);
  await expect(
    navigator.serviceWorker.getRegistrations(),
  ).rejects.toMatchObject({ name: "UnknownError" });
  expect(cache.values).toEqual(before);
  expect(errors.mock.calls).toEqual([
    [expect.stringContaining("a newer version of this app"), NEWER],
  ]);
  expect(console.warn).not.toHaveBeenCalled();
});

type Lists = Array<unknown> | Record<string, Array<unknown>>;

function together(stored: Lists, added: Lists): Lists {
  if (Array.isArray(stored)) return [...stored, ...Object.values(added)];
  const all = new Map(Object.entries(stored));
  for (const [name, list] of Object.entries(added))
    all.set(name, [...(all.get(name) ?? []), ...(list as Array<unknown>)]);
  return Object.fromEntries(all);
}

it.each(stores)(
  "keeps the $name that another page stored after this page read them",
  async ({ key, earlier, add, change }) => {
    installServiceWorkers();
    await add();
    const own = JSON.parse(cache.values.get(key) ?? "null") as Lists;
    const text = JSON.stringify(together(own, earlier));
    cache.values.set(key, text);
    await change();
    await vi.waitFor(() => {
      expect(cache.values.get(key)).not.toBe(text);
    });
    expect(cache.values.get(key)).toContain(EARLIER);
  },
);

it("starts an app without storage with none of the last one's service workers", async () => {
  for (const name of ["first", "second"]) {
    await running.app?.destroy();
    running.app = launch(Counter, { url: `${origin}/` });
    const { serviceWorker } = navigator;
    expect(await serviceWorker.getRegistrations(), name).toEqual([]);
    const registration = await serviceWorker.register("/later/sw.js");
    await expect.poll(() => registration.active?.state).toBe("activated");
  }
});

it("sees that another page removed the push subscription", async () => {
  installServiceWorkers();
  await subscribePush(LATER, SUBSCRIPTION, false, () => true);
  expect(await pushSubscription(LATER)).not.toBeNull();
  cache.values.delete("nativium:push");
  expect(await pushSubscription(LATER)).toBeNull();
});

it("keeps no push subscription when another page unregisters the service worker while subscribe() runs", async () => {
  const registration = await navigator.serviceWorker.register("/later/sw.js");
  await expect.poll(() => registration.active?.state).toBe("activated");
  const refused = expect(
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey:
        "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  cache.values.delete("nativium:service-workers");
  await refused;
  expect(cache.values.has("nativium:push")).toBe(false);
  await expect.poll(() => running.app?.push.isRegistered).toBe(false);
});

it("gives two calls that subscribe at once the same push subscription", async () => {
  installServiceWorkers();
  const [first, second] = await Promise.all([
    subscribePush(LATER, SUBSCRIPTION, false, () => true),
    subscribePush(LATER, SUBSCRIPTION, false, () => true),
  ]);
  expect(second.endpoint).toBe(first.endpoint);
  expect(await isUnsubscribed(LATER)).toBe(true);
  expect(await pushSubscription(LATER)).toBeNull();
});

it.each([
  { page: "is still showing", isKept: true },
  { page: "no longer shows", isKept: false },
])(
  "leaves the record of a notification that another page $page: $isKept",
  async ({ isKept }) => {
    installServiceWorkers();
    cache.values.set(
      "nativium:notifications",
      JSON.stringify([{ id: "a", key: "a", scope: EARLIER, tag: "" }]),
    );
    const host = nativeHost();
    if (host != null) host.isClaimed = () => isKept;
    expect(await listNotifications(EARLIER, "", false)).toEqual([]);
    expect(cache.values.has("nativium:notifications")).toBe(isKept);
  },
);

it("reads the syncs and background fetches again a minute after a failed read", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  running.app?.setOnline(true);
  cache.values.set(
    "nativium:sync",
    JSON.stringify({
      oneShot: [],
      periodic: [{ scope: EARLIER, tag: "b", minInterval: 0, next: 0 }],
    }),
  );
  cache.values.set(
    "nativium:background-fetch",
    JSON.stringify([{ ...FETCH, isDispatched: true }]),
  );
  cache.isFailing = true;
  installServiceWorkers();
  await vi.advanceTimersByTimeAsync(RECORDS_RETRY_DELAY - 1);
  cache.isFailing = false;
  expect(cache.values.size).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  await vi.waitFor(() => {
    expect(cache.values.size).toBe(0);
  });
});

it("keeps a background fetch whose event is running when the late read comes", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  running.app?.setOnline(true);
  const fetches = (): Array<typeof FETCH> =>
    JSON.parse(cache.values.get("nativium:background-fetch") ?? "[]") as Array<
      typeof FETCH
    >;
  cache.isFailing = true;
  installServiceWorkers();
  await vi.advanceTimersByTimeAsync(RECORDS_RETRY_DELAY / 2);
  cache.isFailing = false;
  await startFetch("later");
  await vi.waitFor(() => {
    expect(fetches()).toMatchObject([{ scope: LATER, isDispatched: true }]);
  });
  await vi.advanceTimersByTimeAsync(RECORDS_RETRY_DELAY);
  expect(fetches()).toMatchObject([{ scope: LATER, isDispatched: true }]);
});

it("resolves ready once a late read finds the service worker, and leaves the page without a controller as Chromium does", async () => {
  const scope = `${origin}/`;
  cache.values.set(
    "nativium:service-workers",
    JSON.stringify([
      {
        scope,
        updateViaCache: "imports",
        scriptURL: `${origin}/sw.js`,
        type: "classic",
        preload: { enabled: false, headerValue: "true" },
      },
    ]),
  );
  cache.isFailing = true;
  installServiceWorkers();
  const { ready } = navigator.serviceWorker;
  cache.isFailing = false;
  await navigator.serviceWorker.register("/sw.js");
  const { scope: found } = await ready;
  expect(found).toBe(scope);
  expect(navigator.serviceWorker.controller).toBeNull();
});

it("doesn't count a sync that never reached a worker as an attempt", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  installServiceWorkers();
  await registerSync(LATER, "c");
  cache.isFailing = true;
  running.app?.setOnline(true);
  await vi.advanceTimersByTimeAsync(5 * RECORDS_RETRY_DELAY);
  expect(JSON.parse(cache.values.get("nativium:sync") ?? "null")).toMatchObject(
    { oneShot: [{ scope: LATER, tag: "c", attempts: 0 }] },
  );
  cache.isFailing = false;
  await vi.advanceTimersByTimeAsync(RECORDS_RETRY_DELAY);
  expect(cache.values.has("nativium:sync")).toBe(false);
});

it("doesn't read the cookie subscriptions again for every cookie written", async () => {
  cache.isFailing = true;
  installServiceWorkers();
  const { loads } = cache;
  for (let index = 0; index < 10; index++) {
    await cookieStore.set(`cookie${index}`, "1");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(cache.loads).toBe(loads);
});

it("closes a shown notification while its record can't be read", async () => {
  installServiceWorkers();
  await showNotification(LATER, NOTIFICATION);
  cache.isFailing = true;
  installServiceWorkers();
  const [shown] = await listNotifications(LATER, "", false);
  expect(shown?.title).toBe("later");
  closeNotification(shown?.id ?? "");
  await vi.waitFor(async () => {
    expect(await listNotifications(LATER, "", false)).toEqual([]);
  });
});
