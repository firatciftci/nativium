import { afterEach, expect, it, vi } from "vitest";
import type { Host } from "#host";
import { dataStore, HeadlessData } from "#headless-data";
import { HeadlessWeb } from "#headless-web";

const ORIGIN = "http://localhost";
const STORES = ["a", "b", "n"];
const later = { setImmediate, setTimeout };
const current = { page: { isClosed: false } };
const reported: Array<string> = [];

async function start(
  data: HeadlessData,
  cacheSize?: number,
): Promise<{
  host: Host;
  hold: (transaction: object) => void;
  release: (transaction: object) => void;
}> {
  vi.resetModules();
  const host = { apply: () => {} } as Host;
  const page = { isClosed: false };
  current.page = page;
  Reflect.set(globalThis, "__nativium", host);
  new HeadlessWeb(undefined, data).serve(host);
  const whileOpen = (run: () => void) => (): void => {
    if (!page.isClosed) run();
  };
  vi.stubGlobal("setImmediate", (run: () => void) =>
    later.setImmediate(whileOpen(run)),
  );
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) =>
    later.setTimeout(whileOpen(run), ms),
  );
  vi.stubGlobal("reportError", (error: unknown) => {
    reported.push(String(error));
  });
  const { hostDataStore } = await import("#web/storage");
  const { createIndexedDB, hold, release } =
    await import("#web/parts/indexeddb/indexeddb");
  const store = hostDataStore(ORIGIN);
  if (store == null) throw new Error("the host has no store");
  vi.stubGlobal("indexedDB", createIndexedDB(store, cacheSize).indexedDB);
  return { host, hold, release };
}

async function settled(request: IDBRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new Error("the request failed"));
    });
  });
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open("db", 1);
  request.addEventListener("upgradeneeded", () => {
    for (const name of STORES)
      request.result.createObjectStore(name).put(0, "k");
  });
  await settled(request);
  return request.result;
}

async function begin(
  cacheSize?: number,
): Promise<
  { data: HeadlessData; db: IDBDatabase } & Awaited<ReturnType<typeof start>>
> {
  const data = new HeadlessData();
  const page = await start(data, cacheSize);
  return { data, db: await open(), ...page };
}

async function close(host: Host): Promise<number> {
  current.page.isClosed = true;
  const began = performance.now();
  while (host.finishWrites?.() === true) {
    if (performance.now() - began > 2900)
      throw new Error("the page still writes");
    for (let turn = 0; turn < 40; turn++) await Promise.resolve();
  }
  return performance.now() - began;
}

async function found(data: HeadlessData): Promise<Array<unknown>> {
  await start(data);
  const db = await open();
  const reading = db.transaction(STORES);
  return Promise.all(
    STORES.map(async (name) => settled(reading.objectStore(name).get("k"))),
  );
}

function put(db: IDBDatabase, name: string, value: unknown): IDBTransaction {
  const transaction = db.transaction(name, "readwrite");
  transaction.objectStore(name).put(value, "k");
  return transaction;
}

function add(db: IDBDatabase, name: string): IDBTransaction {
  const transaction = db.transaction(name, "readwrite");
  const store = transaction.objectStore(name);
  const reading = store.get("k");
  reading.addEventListener("success", () => {
    store.put(Number(reading.result) + 1, "k");
  });
  return transaction;
}

function readForever(transaction: IDBTransaction): void {
  const read = (): void => {
    transaction.objectStore("a").get("k").addEventListener("success", read);
  };
  read();
}

function endsOf(...transactions: Array<IDBTransaction>): Array<string> {
  const ends: Array<string> = [];
  for (const transaction of transactions)
    for (const type of ["abort", "complete"])
      transaction.addEventListener(type, () => {
        ends.push(type);
      });
  return ends;
}

function fail(): never {
  throw new Error("the app's own mistake");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  reported.length = 0;
});

it("keeps the writes that the page has begun", async () => {
  const { data, host, db } = await begin();
  put(db, "a", 1).commit();
  put(db, "a", 2);
  add(db, "b");
  expect(await close(host)).toBeLessThan(500);
  expect(await found(data)).toEqual([2, 1, 0]);
});

it("reads a row that isn't in memory, and keeps what was written from it", async () => {
  const before = await begin();
  add(before.db, "a");
  await close(before.host);
  const { host } = await start(before.data);
  const db = await open();
  add(db, "a");
  await close(host);
  expect(await found(before.data)).toEqual([2, 0, 0]);
});

it("keeps the other writes when a read fails", async () => {
  const before = await begin();
  await close(before.host);
  const { host } = await start(before.data);
  const db = await open();
  const ends = endsOf(add(db, "a"));
  put(db, "b", 1);
  const store = dataStore(before.data);
  vi.spyOn(store, "read").mockImplementationOnce(fail);
  await close(host);
  vi.restoreAllMocks();
  expect(ends).toEqual(["abort"]);
  expect(await found(before.data)).toEqual([0, 1, 0]);
});

it.each([
  ["complete", (db: IDBDatabase) => put(db, "a", 1)],
  ["complete", (db: IDBDatabase) => add(db, "a")],
  [
    "abort",
    (db: IDBDatabase) => {
      const transaction = put(db, "a", 1);
      transaction.abort();
      return transaction;
    },
  ],
] as const)(
  "goes on after a %s listener that throws, and reports it",
  async (type, write) => {
    const { data, host, db } = await begin();
    const transaction = write(db);
    transaction.addEventListener(type, fail);
    add(db, "a");
    add(db, "b");
    await close(host);
    expect(await found(data)).toEqual([type === "abort" ? 1 : 2, 1, 0]);
    expect(reported).toEqual(["Error: the app's own mistake"]);
  },
);

it("aborts the transaction whose write fails, and the next one starts from what is stored", async () => {
  const { data, host, db } = await begin();
  const store = dataStore(data);
  vi.spyOn(store, "write").mockImplementationOnce(() => {
    throw new DOMException("database or disk is full", "QuotaExceededError");
  });
  const ends = endsOf(add(db, "a"), add(db, "a"));
  await close(host);
  expect(ends).toEqual(["abort", "complete"]);
  expect(await found(data)).toEqual([1, 0, 0]);
});

it("says that a write failed when it was under way as the page closed", async () => {
  const { data, host, db } = await begin();
  vi.spyOn(dataStore(data), "write").mockImplementationOnce(() => {
    current.page.isClosed = true;
    fail();
  });
  const ends = endsOf(add(db, "a"));
  await vi.waitUntil(() => current.page.isClosed, { timeout: 2000 });
  await close(host);
  expect(ends).not.toContain("complete");
  expect(await found(data)).toEqual([0, 0, 0]);
});

it("keeps the write that a worker has just committed, and the page's behind it", async () => {
  const { data, host, db, hold, release } = await begin();
  const shared = db.transaction("a", "readwrite");
  hold(shared);
  await settled(shared.objectStore("a").put(5, "k"));
  await new Promise((resolve) => {
    later.setTimeout(resolve, 20);
  });
  add(db, "a");
  release(shared);
  await close(host);
  expect(await found(data)).toEqual([6, 0, 0]);
});

it("aborts the transaction that a worker holds open, and keeps the page's behind it", async () => {
  const { data, host, db, hold } = await begin();
  const shared = db.transaction("a", "readwrite");
  hold(shared);
  await settled(shared.objectStore("a").put(5, "k"));
  add(db, "a");
  expect(await close(host)).toBeLessThan(500);
  expect(await found(data)).toEqual([1, 0, 0]);
});

it("keeps the running transaction's writes when it aborts one that a worker holds behind it", async () => {
  const { data, host, db, hold } = await begin();
  const running = db.transaction("a", "readwrite");
  const ends = endsOf(running);
  await settled(running.objectStore("a").put(1, "k"));
  hold(put(db, "a", 2));
  await close(host);
  expect(ends).toEqual(["complete"]);
  expect(await found(data)).toEqual([1, 0, 0]);
});

it("keeps a committed transaction's writes when it aborts the one behind it after a second", async () => {
  const { data, host, db } = await begin();
  const committed = db.transaction("a", "readwrite");
  const ends = endsOf(committed);
  const store = committed.objectStore("a");
  store.put(1, "k").addEventListener("success", () => {
    const end = performance.now() + 1100;
    while (performance.now() < end);
  });
  store.put(1, "other");
  committed.commit();
  put(db, "a", 2);
  await close(host);
  expect(ends).toEqual(["complete"]);
  expect(await found(data)).toEqual([1, 0, 0]);
});

it.each(["readonly", "readwrite"] as const)(
  "aborts a %s transaction that always asks for more after a second, and keeps the write behind it",
  async (mode) => {
    const { data, host, db } = await begin();
    readForever(db.transaction("a", mode));
    put(db, "a", 1).commit();
    const took = await close(host);
    expect(took).toBeGreaterThan(900);
    expect(took).toBeLessThan(2000);
    expect(await found(data)).toEqual([1, 0, 0]);
  },
);

it("doesn't wait for a read that nothing waits behind", async () => {
  const { data, host, db } = await begin();
  readForever(db.transaction("a"));
  put(db, "b", 1);
  expect(await close(host)).toBeLessThan(500);
  expect(await found(data)).toEqual([0, 1, 0]);
});

it("doesn't start the transaction that a complete listener asks for", async () => {
  const { data, host, db } = await begin();
  put(db, "a", 1).addEventListener("complete", () => {
    put(db, "a", 2);
  });
  await close(host);
  expect(await found(data)).toEqual([1, 0, 0]);
});

it("keeps the last writes when they don't fit in memory", async () => {
  const { data, host, db } = await begin(1);
  add(db, "a");
  add(db, "b");
  add(db, "a");
  await close(host);
  expect(await found(data)).toEqual([2, 1, 0]);
});
