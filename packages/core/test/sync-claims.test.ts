import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredFetch } from "#web/background-fetch-store";
import type { BackgroundFetchState } from "#web/background-fetch.native";
import type { LocalService } from "#web/service-worker-local";

const SYNC = "nativium:sync";
const FETCHES = "nativium:background-fetch";
const SCOPE = "https://example.com/";
const HOUR = 60 * 60 * 1000;

const native = vi.hoisted(() => ({
  states: [] as Array<{ key: string }>,
  discarded: [] as Array<string>,
}));

vi.mock("#web/background-fetch.native", () => ({
  default: {
    supported: true,
    on: () => {},
    start: async () => {},
    states: async () => native.states,
    abort: () => {},
    discard: (key: string) => {
      native.discarded.push(key);
      native.states = native.states.filter((state) => state.key !== key);
    },
  },
}));

vi.mock("#native/linked", () => ({ useFamily: () => {} }));

const store = new Map<string, string>();
const claims = new Set<string>();

function isSwapped(
  key: string,
  from: string | null,
  to: string | null,
): boolean {
  if ((store.get(key) ?? null) !== from) return false;
  save(key, to);
  return true;
}

function save(key: string, value: string | null): void {
  if (value == null) store.delete(key);
  else store.set(key, value);
}

function stored(key: string): unknown {
  return JSON.parse(store.get(key) ?? "null");
}

beforeEach(() => {
  store.clear();
  claims.clear();
  native.states = [];
  native.discarded = [];
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("__nativium", {
    cache: {
      load: () => JSON.stringify(Object.fromEntries(store)),
      set: save,
      swap: isSwapped,
    },
    claim: (name: string) => {
      if (claims.has(name)) return false;
      claims.add(name);
      return true;
    },
    isClaimed: (name: string) => claims.has(name),
    release: (name: string) => {
      claims.delete(name);
    },
    serviceHost: {
      load: (key: string) => store.get(key) ?? null,
      save,
      swap: isSwapped,
      body: () => null,
      finish: () => {},
    },
  });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Handled = { type: string; tag: unknown; end: (isOk: boolean) => void };

async function wake(
  local: Pick<LocalService, "kind"> & object,
  isStarted = true,
): Promise<Array<Handled>> {
  vi.resetModules();
  const { localService } = await import("#web/service-worker-local");
  const service = localService({
    origin: "https://example.com",
    scope: SCOPE,
    ...local,
  } as LocalService);
  const handled: Array<Handled> = [];
  service.attach(({ data }) => {
    const [, id, type, init] = data as [
      string,
      number,
      string,
      { tag?: string },
    ];
    handled.push({
      type,
      tag: init.tag,
      end: (isOk) => service.send(["done", id, isOk]),
    });
  });
  service.send(["evaluated", isStarted, false]);
  await vi.advanceTimersByTimeAsync(0);
  return handled;
}

async function openPage(isDone: (tag: string) => boolean = () => true) {
  vi.resetModules();
  const page = await import("#web/sync");
  const ran: Array<string> = [];
  page.listenToSync(async (_scope, _type, { tag }) => {
    ran.push(String(tag));
    return isDone(String(tag));
  });
  await vi.advanceTimersByTimeAsync(0);
  return { ...page, ran };
}

const SEND = { scope: SCOPE, tag: "send", attempts: 0, next: 0 };

it("runs a sync once when a page opens while a wake's handler still runs", async () => {
  save(
    SYNC,
    JSON.stringify({
      oneShot: [SEND],
      periodic: [{ scope: SCOPE, tag: "news", minInterval: 0, next: 0 }],
    }),
  );
  const handled = await wake({ kind: "wake" });
  expect(handled.map(({ tag }) => tag)).toEqual(["send", "news"]);
  const page = await openPage();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(page.ran).toEqual([]);
  for (const { end } of handled) end(true);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(page.ran).toEqual([]);
  expect(stored(SYNC)).toMatchObject({
    oneShot: [],
    periodic: [{ tag: "news" }],
  });
});

it("keeps what the page registered while a wake's handler ran", async () => {
  save(SYNC, JSON.stringify({ oneShot: [SEND], periodic: [] }));
  const [send] = await wake({ kind: "wake" });
  const page = await openPage((tag) => tag !== "later");
  await page.registerSync(SCOPE, "later");
  await page.registerPeriodicSync(SCOPE, "news", 0);
  await vi.advanceTimersByTimeAsync(0);
  send!.end(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(page.ran).toEqual(["later"]);
  expect(stored(SYNC)).toMatchObject({
    oneShot: [{ tag: "later", attempts: 1 }],
    periodic: [{ tag: "news" }],
  });
});

it.each([true, false])(
  "runs a tag again, as a first attempt, when it's registered while its handler runs and that one ends with %s",
  async (isOk) => {
    save(
      SYNC,
      JSON.stringify({ oneShot: [{ ...SEND, attempts: 2 }], periodic: [] }),
    );
    const [send] = await wake({ kind: "wake" });
    const page = await openPage(() => false);
    await page.registerSync(SCOPE, "send");
    await vi.advanceTimersByTimeAsync(0);
    expect(page.ran).toEqual([]);
    send!.end(isOk);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(page.ran).toEqual(["send"]);
    expect(stored(SYNC)).toMatchObject({
      oneShot: [{ tag: "send", attempts: 1 }],
    });
  },
);

it("a sync whose worker can't load backs off, and ends with an error after its last attempt", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  save(
    SYNC,
    JSON.stringify({
      oneShot: [SEND],
      periodic: [{ scope: SCOPE, tag: "news", minInterval: 0, next: 0 }],
    }),
  );
  const started = Date.now();
  for (const [index, minutes] of [5, 15].entries()) {
    expect(await wake({ kind: "wake" }, false)).toEqual([]);
    expect(stored(SYNC)).toEqual({
      oneShot: [
        { ...SEND, attempts: index + 1, next: Date.now() + minutes * 60_000 },
      ],
      periodic: [
        {
          scope: SCOPE,
          tag: "news",
          minInterval: 0,
          next: started + 12 * HOUR,
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(minutes * 60_000);
  }
  expect(errors).not.toHaveBeenCalled();
  await wake({ kind: "wake" }, false);
  expect(stored(SYNC)).toMatchObject({
    oneShot: [],
    periodic: [{ tag: "news" }],
  });
  expect(errors.mock.calls).toEqual([
    [
      "[nativium] The sync 'send' ended after 3 attempts, because the service worker of 'https://example.com/' couldn't load. Register it again to try again.",
    ],
  ]);
  errors.mockRestore();
});

it("runs a sync in the page once the wake that claimed it is gone", async () => {
  save(SYNC, JSON.stringify({ oneShot: [SEND], periodic: [] }));
  await wake({ kind: "wake" });
  const page = await openPage();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(page.ran).toEqual([]);
  claims.clear();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(page.ran).toEqual(["send"]);
  expect(store.has(SYNC)).toBe(false);
});

it("doesn't fire a periodic sync again before its next period when the app dies while the handler runs", async () => {
  save(
    SYNC,
    JSON.stringify({
      oneShot: [],
      periodic: [{ scope: SCOPE, tag: "news", minInterval: 0, next: 0 }],
    }),
  );
  const handled = await wake({ kind: "wake" });
  expect(handled.map(({ tag }) => tag)).toEqual(["news"]);
  claims.clear();
  const page = await openPage();
  await vi.advanceTimersByTimeAsync(11 * HOUR);
  expect(page.ran).toEqual([]);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(page.ran).toEqual(["news"]);
});

function fetched(key: string): StoredFetch {
  return {
    key,
    scope: SCOPE,
    id: key,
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
}

it("leaves a background fetch to the wake whose handler still reads it, and keeps the page's own", async () => {
  const state: BackgroundFetchState = {
    key: "episode",
    downloaded: 5,
    uploaded: 0,
    isFinished: true,
    failure: "",
    outcomes: [{ status: 200, url: SCOPE, headers: [], error: "" }],
  };
  save(FETCHES, JSON.stringify([fetched("episode")]));
  native.states = [state];
  const handled = await wake({
    kind: "fetch",
    key: "episode",
    state,
  } as object & { kind: "fetch" });
  expect(handled.map(({ type }) => type)).toEqual(["backgroundfetchsuccess"]);
  vi.resetModules();
  const page = await import("#web/background-fetch");
  const ran: Array<string> = [];
  page.listenToBackgroundFetch(
    async (_scope, type) => {
      ran.push(type);
      return true;
    },
    () => {},
  );
  await vi.advanceTimersByTimeAsync(0);
  await page.startBackgroundFetch(SCOPE, "later", [], {
    title: "",
    icons: [],
    downloadTotal: 0,
  });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(native.discarded).toEqual([]);
  handled[0]!.end(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(stored(FETCHES)).toMatchObject([
    { id: "episode", isDispatched: true, recordsAvailable: false },
    { id: "later", isDispatched: false },
  ]);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(ran).toEqual([]);
  expect(native.discarded).toEqual(["episode"]);
  expect(stored(FETCHES)).toMatchObject([{ id: "later" }]);
});
