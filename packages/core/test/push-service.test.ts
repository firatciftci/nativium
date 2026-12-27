import { Buffer } from "node:buffer";
import { afterEach, expect, it } from "vitest";
import type {
  BackgroundFetchInfo,
  ResponseWire,
} from "#web/background-fetch-objects";
import type { StoredFetch } from "#web/background-fetch-store";
import type { BackgroundFetchState } from "#web/background-fetch.native";
import type { NotificationRecord } from "#web/notification-objects";
import type { StoredSubscription } from "#web/push-objects";
import { encryptPush } from "#headless-push";
import { GENERIC_BODY, spendBudget } from "#web/push-objects";
import { localService } from "#web/service-worker-local";

const HOUR = 60 * 60 * 1000;
const SCOPE = "https://example.com/";

it("allows silent pushes from Chrome's budget for a fully engaged site", () => {
  const now = Date.UTC(2026, 11, 13);
  let budget = {
    awarded: null as number | null,
    chunks: [] as Array<{ amount: number; expires: number }>,
  };
  let allowed = 0;
  for (let index = 0; index < 30; index++) {
    const spent = spendBudget(budget, now);
    budget = spent.budget;
    if (spent.isAllowed) allowed += 1;
  }
  expect(allowed).toBe(24);
  expect(spendBudget(budget, now + 4 * HOUR - 1).isAllowed).toBe(false);
  expect(spendBudget(budget, now + 4 * HOUR).isAllowed).toBe(true);
  expect(spendBudget(budget, now + 5 * 24 * HOUR).budget.chunks).toEqual([
    { amount: 46, expires: now + 9 * 24 * HOUR },
  ]);
});

async function subscription(): Promise<{
  stored: StoredSubscription;
  encrypt: (text: string) => string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const p256dh = Buffer.from(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  return {
    stored: {
      id: "one",
      scope: SCOPE,
      endpoint: "apns:token?subscription=one",
      key: Buffer.alloc(65, 4).toString("base64"),
      p256dh: p256dh.toString("base64"),
      auth: auth.toString("base64"),
      privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
    },
    encrypt: (text) =>
      encryptPush(p256dh, auth, Buffer.from(text)).toString("base64"),
  };
}

type Host = {
  shown: Array<{
    id: string;
    record: string;
    title: string;
    body: string;
    isSilent: boolean;
    key: string;
  }>;
  budget: string | null;
  sync: string | null;
  fetches: string | null;
  bodies: Map<string, ArrayBuffer>;
  finished: Promise<boolean>;
};

function install(): Host {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const host: Host = {
    shown: [],
    budget: null,
    sync: null,
    fetches: null,
    bodies: new Map(),
    finished: promise,
  };
  const fields = {
    "nativium:push-budget": "budget",
    "nativium:sync": "sync",
    "nativium:background-fetch": "fetches",
  } as const;
  Reflect.set(globalThis, "__nativium", {
    serviceHost: {
      show: (request: string, done: (error: string | null) => void) => {
        const parsed = JSON.parse(request) as Host["shown"][number];
        host.shown = host.shown.filter((item) => item.key !== parsed.key);
        host.shown.push(parsed);
        done(null);
      },
      shown: (done: (list: string) => void) => {
        done(
          JSON.stringify(host.shown.map(({ id, record }) => ({ id, record }))),
        );
      },
      close: (keys: string) => {
        const closed = new Set(JSON.parse(keys) as Array<string>);
        host.shown = host.shown.filter((item) => !closed.has(item.key));
      },
      load: (key: keyof typeof fields) => host[fields[key]],
      save: (key: keyof typeof fields, value: string | null) => {
        host[fields[key]] = value;
      },
      swap: (
        key: keyof typeof fields,
        from: string | null,
        to: string | null,
      ) => {
        if (host[fields[key]] !== from) return false;
        host[fields[key]] = to;
        return true;
      },
      body: (key: string, index: number) =>
        host.bodies.get(`${key} ${index}`) ?? null,
      finish: (isDone: boolean) => {
        resolve(isDone);
      },
    },
  });
  return host;
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__nativium");
});

const RECORD: Omit<NotificationRecord, "id" | "scope"> = {
  title: "Hello",
  dir: "auto",
  lang: "",
  body: "from the worker",
  tag: "greeting",
  icon: "",
  image: "",
  badge: "",
  vibrate: [],
  timestamp: 1,
  requireInteraction: false,
  silent: null,
  renotify: false,
  showTrigger: null,
  data: new Uint8Array([1]),
  actions: [],
};

it("runs a push in the service extension and shows the worker's notification", async () => {
  const host = install();
  const { stored, encrypt } = await subscription();
  const service = localService({
    kind: "push",
    origin: "https://example.com",
    subscription: stored,
    payload: encrypt("hello there"),
  });
  const received: Array<unknown> = [];
  service.attach(({ data }) => {
    received.push(data);
  });
  service.send(["evaluated", true, false]);
  await expect.poll(() => received.length).toBe(1);
  const [op, id, type, init] = received[0] as [
    string,
    number,
    string,
    { data: Uint8Array },
  ];
  expect([op, type, new TextDecoder().decode(init.data)]).toEqual([
    "event",
    "push",
    "hello there",
  ]);
  service.send([
    "call",
    7,
    "showNotification",
    SCOPE,
    {
      ...RECORD,
      shown: { icon: RECORD.icon, image: "", badge: "", actions: [] },
      id: "",
      scope: SCOPE,
    },
  ]);
  service.send(["call", 8, "matchAll", true, "window"]);
  service.send(["call", 9, "pushSubscription", SCOPE]);
  service.send(["call", 10, "focus", "x"]);
  await expect.poll(() => received.length).toBe(5);
  received.sort(
    (first, second) =>
      Number((first as Array<unknown>)[1]) -
      Number((second as Array<unknown>)[1]),
  );
  expect(received[1]).toEqual(["result", 7, true, null]);
  expect(received[2]).toEqual(["result", 8, true, []]);
  expect(
    (received[3] as [string, number, boolean, { endpoint: string }])[3]
      .endpoint,
  ).toBe(stored.endpoint);
  expect(received[4]).toEqual([
    "result",
    10,
    false,
    { name: "TypeError", message: "The client was not found." },
  ]);
  service.send(["call", 11, "getNotifications", SCOPE, "greeting", false]);
  await expect.poll(() => received.length).toBe(6);
  const listed = (
    received[5] as [string, number, boolean, Array<NotificationRecord>]
  )[3];
  expect(
    listed.map(({ title, body, tag, scope }) => [title, body, tag, scope]),
  ).toEqual([["Hello", "from the worker", "greeting", SCOPE]]);
  service.send(["done", id, true]);
  await host.finished;
  expect(host.shown.map(({ title, key }) => [title, key])).toEqual([
    ["Hello", `${SCOPE}#greeting`],
  ]);
  expect(host.budget).toBeNull();
});

it("shows Chrome's generic notification when a push shows nothing and the budget is spent", async () => {
  const host = install();
  const { stored } = await subscription();
  host.budget = JSON.stringify({
    awarded: Date.now(),
    chunks: [{ amount: 1, expires: Date.now() + HOUR }],
  });
  const service = localService({
    kind: "push",
    origin: "https://example.com:8443",
    subscription: stored,
    payload: "",
  });
  const received: Array<unknown> = [];
  service.attach(({ data }) => {
    received.push(data);
  });
  service.send(["evaluated", true, false]);
  await expect.poll(() => received.length).toBe(1);
  expect((received[0] as Array<unknown>)[3]).toEqual({ data: null });
  service.send(["done", 1, true]);
  await host.finished;
  expect(
    host.shown.map(({ title, body, isSilent, key, record }) => [
      title,
      body,
      isSilent,
      key,
      record,
    ]),
  ).toEqual([
    [
      "example.com:8443",
      GENERIC_BODY,
      true,
      `${SCOPE}#user_visible_auto_notification`,
      "",
    ],
  ]);
});

it("lets a silent push through while budget is left", async () => {
  const host = install();
  const { stored } = await subscription();
  const service = localService({
    kind: "push",
    origin: "https://example.com",
    subscription: stored,
    payload: "",
  });
  service.attach(() => {});
  service.send(["evaluated", true, false]);
  service.send(["done", 1, true]);
  expect(await host.finished).toBe(true);
  expect(host.shown).toEqual([]);
  expect(JSON.parse(host.budget ?? "{}")).toMatchObject({
    chunks: [{ amount: 46 }],
  });
});

it.each([
  ["whose script is gone", ["evaluated", false, false]],
  ["whose handler throws", ["done", 1, true, true]],
  ["whose promise is rejected", ["done", 1, false, false]],
])("leaves the push's own notification to a worker %s", async (_, message) => {
  const host = install();
  const { stored } = await subscription();
  host.budget = JSON.stringify({ awarded: Date.now(), chunks: [] });
  const service = localService({
    kind: "push",
    origin: "https://example.com",
    subscription: stored,
    payload: "",
    hasOriginal: true,
  });
  service.attach(() => {});
  service.send(message);
  expect(await host.finished).toBe(false);
  expect(host.shown).toEqual([]);
});

it("runs the due syncs of one scope on a wake and keeps Chromium's retry", async () => {
  const host = install();
  const now = Date.now();
  host.sync = JSON.stringify({
    oneShot: [
      { scope: SCOPE, tag: "ok", attempts: 0, next: 0 },
      { scope: SCOPE, tag: "failing", attempts: 0, next: 0 },
      { scope: SCOPE, tag: "later", attempts: 1, next: now + HOUR },
      {
        scope: "https://other.example/",
        tag: "elsewhere",
        attempts: 0,
        next: 0,
      },
    ],
    periodic: [{ scope: SCOPE, tag: "news", minInterval: 0, next: now - 1 }],
  });
  const service = localService({
    kind: "wake",
    origin: "https://example.com",
    scope: SCOPE,
  });
  const received: Array<Array<unknown>> = [];
  service.attach(({ data }) => {
    received.push(data as Array<unknown>);
  });
  service.send(["evaluated", true, false]);
  await expect.poll(() => received.length).toBe(3);
  for (const [, id, , init] of received)
    service.send(["done", id, (init as { tag: string }).tag !== "failing"]);
  await host.finished;
  expect(received.map(([op, , type, init]) => [op, type, init])).toEqual([
    ["event", "sync", { tag: "ok", lastChance: false }],
    ["event", "sync", { tag: "failing", lastChance: false }],
    ["event", "periodicsync", { tag: "news" }],
  ]);
  const stored = JSON.parse(host.sync) as {
    oneShot: Array<{ tag: string; attempts: number; next: number }>;
    periodic: Array<{ tag: string; next: number }>;
  };
  expect(stored.oneShot.map(({ tag, attempts }) => [tag, attempts])).toEqual([
    ["failing", 1],
    ["later", 1],
    ["elsewhere", 0],
  ]);
  expect(stored.oneShot[0]!.next - now).toBeGreaterThanOrEqual(5 * 60 * 1000);
  expect(stored.periodic[0]!.next - now).toBeGreaterThanOrEqual(12 * HOUR);
});

function storedFetch(key: string, id: string): StoredFetch {
  return {
    key,
    scope: SCOPE,
    id,
    uploadTotal: 0,
    uploaded: 0,
    downloadTotal: 0,
    downloaded: 0,
    result: "",
    failureReason: "",
    recordsAvailable: true,
    requests: [{ url: `${SCOPE}${id}.txt`, method: "GET", headers: [] }],
    title: "Downloading",
    icon: "",
    state: null,
    isDispatched: false,
  };
}

it("dispatches a background fetch that finished while no page ran", async () => {
  const host = install();
  host.fetches = JSON.stringify([
    storedFetch("one", "episode"),
    storedFetch("two", "other"),
  ]);
  host.bodies.set("one 0", new TextEncoder().encode("hello").buffer);
  const service = localService({
    kind: "fetch",
    origin: "https://example.com",
    scope: SCOPE,
    key: "one",
    state: {
      key: "one",
      downloaded: 5,
      uploaded: 0,
      isFinished: true,
      failure: "",
      outcomes: [
        {
          status: 200,
          url: `${SCOPE}episode.txt`,
          headers: [["content-type", "text/plain"]],
          error: "",
        },
      ],
    },
  });
  const received: Array<Array<unknown>> = [];
  service.attach(({ data }) => {
    received.push(data as Array<unknown>);
  });
  service.send(["evaluated", true, false]);
  await expect.poll(() => received.length).toBe(1);
  const [op, id, type, init] = received[0]!;
  expect([op, type]).toEqual(["event", "backgroundfetchsuccess"]);
  expect((init as { registration: BackgroundFetchInfo }).registration).toEqual(
    expect.objectContaining({
      key: "one",
      id: "episode",
      result: "success",
      failureReason: "",
      downloaded: 5,
      recordsAvailable: true,
    }),
  );
  service.send(["call", 2, "backgroundFetchResponse", "one", 0]);
  service.send(["call", 3, "backgroundFetchIds", SCOPE]);
  service.send(["call", 4, "backgroundFetchGet", SCOPE, "episode"]);
  service.send([
    "call",
    5,
    "backgroundFetchUpdateUI",
    "one",
    { title: "Ready to watch", icons: [] },
  ]);
  await expect.poll(() => received.length).toBe(5);
  const results = new Map(
    received.slice(1).map(([, call, , value]) => [call, value]),
  );
  const response = results.get(2) as Extract<
    ResponseWire,
    { kind: "response" }
  >;
  expect([
    response.status,
    response.url,
    response.headers,
    new TextDecoder().decode(response.body),
  ]).toEqual([
    200,
    `${SCOPE}episode.txt`,
    [["content-type", "text/plain"]],
    "hello",
  ]);
  expect(results.get(3)).toEqual(["other"]);
  expect(results.get(4)).toBeNull();
  service.send(["done", id, true]);
  await host.finished;
  const saved = JSON.parse(host.fetches) as Array<StoredFetch>;
  expect(
    saved.map(({ key, isDispatched, recordsAvailable, title, result }) => [
      key,
      isDispatched,
      recordsAvailable,
      title,
      result,
    ]),
  ).toEqual([
    ["one", true, false, "Ready to watch", "success"],
    ["two", false, true, "Downloading", ""],
  ]);
});

it("reports a failed background fetch and skips one already dispatched", async () => {
  const host = install();
  const dispatched = { ...storedFetch("done", "old"), isDispatched: true };
  host.fetches = JSON.stringify([storedFetch("bad", "broken"), dispatched]);
  const state = (key: string): BackgroundFetchState => ({
    key,
    downloaded: 0,
    uploaded: 0,
    isFinished: true,
    failure: "",
    outcomes: [{ status: 404, url: `${SCOPE}x`, headers: [], error: "" }],
  });
  const failing = localService({
    kind: "fetch",
    origin: "https://example.com",
    scope: SCOPE,
    key: "bad",
    state: state("bad"),
  });
  const received: Array<Array<unknown>> = [];
  failing.attach(({ data }) => {
    received.push(data as Array<unknown>);
  });
  failing.send(["evaluated", true, false]);
  await expect.poll(() => received.length).toBe(1);
  expect(received[0]![2]).toBe("backgroundfetchfail");
  expect(
    (received[0]![3] as { registration: BackgroundFetchInfo }).registration
      .failureReason,
  ).toBe("bad-status");
  failing.send(["done", received[0]![1], true]);
  await host.finished;

  const again = install();
  again.fetches = JSON.stringify([dispatched]);
  const skipped = localService({
    kind: "fetch",
    origin: "https://example.com",
    scope: SCOPE,
    key: "done",
    state: state("done"),
  });
  const events: Array<unknown> = [];
  skipped.attach(({ data }) => {
    events.push(data);
  });
  skipped.send(["evaluated", true, false]);
  await again.finished;
  expect(events).toEqual([]);
});
