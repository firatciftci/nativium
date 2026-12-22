import { afterEach, expect, it, vi } from "vitest";
import { dataStore, HeadlessData } from "#headless-data";
import type { Globals } from "./storage-host.ts";
import { launch } from "./storage-host.ts";

type Opened = { db: IDBDatabase; upgradedFrom: number | null };
type Failing = "read" | "write";

async function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("failed")),
    );
  });
}

async function open(
  { indexedDB }: Globals,
  name: number | string = "notes",
): Promise<Opened> {
  const request = indexedDB.open(name as string, 1);
  let upgradedFrom: number | null = null;
  request.onupgradeneeded = (event) => {
    upgradedFrom = event.oldVersion;
    if (!request.result.objectStoreNames.contains("notes"))
      request.result.createObjectStore("notes");
  };
  const db = await settled(request);
  return { db, upgradedFrom };
}

async function count(globals: Globals): Promise<number> {
  const { db, upgradedFrom } = await open(globals);
  expect(upgradedFrom).toBeNull();
  const total = await settled(
    db.transaction("notes").objectStore("notes").count(),
  );
  db.close();
  return total;
}

async function seeded(name = "notes"): Promise<HeadlessData> {
  const data = new HeadlessData();
  const { db } = await open(launch(data), name);
  const transaction = db.transaction("notes", "readwrite");
  for (let index = 0; index < 100; index++)
    transaction.objectStore("notes").put(`note ${index}`, index);
  await new Promise((resolve) => {
    transaction.addEventListener("complete", resolve);
  });
  db.close();
  return data;
}

function failNext(data: HeadlessData, kind: Failing, after = 0): void {
  const store = dataStore(data);
  const original = store[kind].bind(store) as (
    ...args: Array<unknown>
  ) => never;
  let left = after;
  const spy = vi.spyOn(store, kind);
  spy.mockImplementation((...args: Array<unknown>) => {
    if (left-- > 0) return original(...args);
    spy.mockRestore();
    throw new Error("disk I/O error");
  });
}

function breakSchema(data: HeadlessData): () => void {
  const store = dataStore(data);
  const origin = "http://localhost";
  const [meta] = store.read(origin, Uint8Array.of(1), Uint8Array.of(2));
  if (meta == null) throw new Error("no schema was stored");
  const [key, value] = meta;
  store.write(origin, [{ type: "put", key, value: Uint8Array.of(0x7b) }]);
  return () => {
    store.write(origin, [{ type: "put", key, value }]);
  };
}

const openFailure = {
  name: "UnknownError",
  message: "Internal error opening backing store for indexedDB.open.",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ["schema", 0],
  ["record counts", 1],
])(
  "fails the open and keeps the records when reading the %s fails",
  async (_, after) => {
    const data = await seeded();
    const globals = launch(data);
    failNext(data, "read", after);
    await expect(open(globals)).rejects.toMatchObject(openFailure);
    expect(await count(globals)).toBe(100);
    expect(await count(launch(data))).toBe(100);
  },
);

it("fails only the open whose read failed when two are queued", async () => {
  const data = await seeded();
  const globals = launch(data);
  failNext(data, "read");
  const order: Array<string> = [];
  const first = async (): Promise<void> => {
    await expect(open(globals)).rejects.toMatchObject(openFailure);
    order.push("first");
  };
  const second = async (): Promise<void> => {
    expect(await count(globals)).toBe(100);
    order.push("second");
  };
  await Promise.all([first(), second()]);
  expect(order).toEqual(["first", "second"]);
});

it("fails the open and keeps the bytes when the stored schema can't be parsed", async () => {
  const data = await seeded();
  const mend = breakSchema(data);
  await expect(open(launch(data))).rejects.toMatchObject(openFailure);
  mend();
  expect(await count(launch(data))).toBe(100);
});

it("fails the open when the read of the record counts comes back empty", async () => {
  const data = await seeded();
  const globals = launch(data);
  const store = dataStore(data);
  const read = store.read.bind(store);
  let calls = 0;
  const spy = vi
    .spyOn(store, "read")
    .mockImplementation((...args) => (++calls === 2 ? [] : read(...args)));
  await expect(open(globals)).rejects.toMatchObject(openFailure);
  spy.mockRestore();
  expect(await count(globals)).toBe(100);
});

it("lists and deletes around a database whose schema can't be parsed", async () => {
  const data = await seeded();
  const { db } = await open(launch(data), "other");
  db.close();
  breakSchema(data);
  const globals = launch(data);
  expect(await globals.indexedDB.databases()).toEqual([
    { name: "other", version: 1 },
  ]);
  const request = globals.indexedDB.deleteDatabase("notes");
  let oldVersion: number | null = null;
  request.addEventListener("success", (event) => {
    oldVersion = (event as IDBVersionChangeEvent).oldVersion;
  });
  await settled(request);
  expect(oldVersion).toBe(0);
  const again = await open(globals);
  expect(again.upgradedFrom).toBe(0);
  const notes = again.db.transaction("notes").objectStore("notes");
  expect(await settled(notes.count())).toBe(0);
});

it("rejects databases() when the read fails", async () => {
  const data = await seeded();
  const { indexedDB } = launch(data);
  failNext(data, "read");
  await expect(indexedDB.databases()).rejects.toMatchObject({
    name: "UnknownError",
    message: "Internal error opening backing store for indexedDB.databases().",
  });
});

it("reports a delete that couldn't be written and keeps the database", async () => {
  const data = await seeded();
  const globals = launch(data);
  failNext(data, "write");
  await expect(
    settled(globals.indexedDB.deleteDatabase("notes")),
  ).rejects.toMatchObject({
    name: "UnknownError",
    message: "Internal error deleting database.",
  });
  expect(await count(globals)).toBe(100);
  expect(await count(launch(data))).toBe(100);
  await settled(globals.indexedDB.deleteDatabase("notes"));
  expect(await launch(data).indexedDB.databases()).toEqual([]);
});

it("reports a delete whose database couldn't be read", async () => {
  const data = await seeded();
  const globals = launch(data);
  failNext(data, "read");
  await expect(
    settled(globals.indexedDB.deleteDatabase("notes")),
  ).rejects.toMatchObject({
    name: "UnknownError",
    message:
      "Internal error opening backing store for indexedDB.deleteDatabase.",
  });
  expect(await count(launch(data))).toBe(100);
});

it("finds a database again when its name isn't given as a string", async () => {
  const data = await seeded("5");
  const { db, upgradedFrom } = await open(launch(data), 5);
  expect(db.name).toBe("5");
  expect(upgradedFrom).toBeNull();
});
