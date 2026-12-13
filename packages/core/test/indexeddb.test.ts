import { afterEach, expect, it, vi } from "vitest";
import { dataStore, HeadlessData } from "#headless-data";
import { Blob, File } from "#web/form-data";
import type { Globals } from "./storage-host.ts";
import { launch } from "./storage-host.ts";

async function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("failed")),
    );
  });
}

async function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("aborted")),
    );
  });
}

async function open(
  { indexedDB }: Globals,
  name: string,
  version?: number,
  upgrade?: (db: IDBDatabase, transaction: IDBTransaction, old: number) => void,
): Promise<IDBDatabase> {
  const request = indexedDB.open(name, version);
  request.onupgradeneeded = (event) => {
    const transaction = request.transaction;
    if (transaction != null)
      upgrade?.(request.result, transaction, event.oldVersion);
  };
  return done(request);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps records, indexes, and key generators across a relaunch", async () => {
  const data = new HeadlessData();
  const first = launch(data);
  const db = await open(first, "library", 1, (connection) => {
    const books = connection.createObjectStore("books", {
      keyPath: "id",
      autoIncrement: true,
    });
    books.createIndex("by_author", "author");
    books.createIndex("by_tag", "tags", { multiEntry: true });
  });
  const write = db.transaction("books", "readwrite");
  const books = write.objectStore("books");
  books.add({ title: "Quarry Memories", author: "Fred", tags: ["a", "b"] });
  books.add({ title: "Water Buffaloes", author: "Fred", tags: ["b"] });
  books.add({ title: "Bedrock Nights", author: "Barney", tags: [] });
  await finished(write);
  db.close();

  const second = launch(data);
  const again = await open(second, "library");
  expect(again.version).toBe(1);
  expect([...again.objectStoreNames]).toEqual(["books"]);
  const read = again.transaction("books", "readwrite");
  const store = read.objectStore("books");
  expect(await done(store.index("by_author").getAll("Fred"))).toHaveLength(2);
  expect(await done(store.index("by_tag").count("b"))).toBe(2);
  expect(await done(store.add({ title: "Next", author: "Wilma" }))).toBe(4);
  await finished(read);
  expect(await second.indexedDB.databases()).toEqual([
    { name: "library", version: 1 },
  ]);
});

it("orders every key type the way IndexedDB compares them after a relaunch", async () => {
  const data = new HeadlessData();
  const keys = [
    -Infinity,
    -1.5,
    0,
    3,
    Infinity,
    new Date(0),
    new Date(1000),
    "",
    "a",
    "a\0",
    "ab",
    "\u{D800}",
    "\u{1F600}",
    "￿",
    new Uint8Array([]).buffer,
    new Uint8Array([0]).buffer,
    new Uint8Array([0, 0]).buffer,
    new Uint8Array([255]).buffer,
    [],
    [1],
    [1, "x"],
    ["a"],
    [[]],
  ];
  const first = launch(data);
  const db = await open(first, "keys", 1, (connection) => {
    connection.createObjectStore("items");
  });
  const write = db.transaction("items", "readwrite");
  for (const [index, key] of keys.toReversed().entries())
    write.objectStore("items").put(index, key);
  await finished(write);
  db.close();

  const second = launch(data);
  const again = await open(second, "keys");
  const stored = await done(
    again.transaction("items").objectStore("items").getAllKeys(),
  );
  expect(stored).toHaveLength(keys.length);
  for (const [index, key] of keys.entries())
    expect(second.indexedDB.cmp(stored[index], key)).toBe(0);
});

it("round-trips structured values, including Blob and File", async () => {
  const data = new HeadlessData();
  const shared = { name: "shared" };
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const sparse: Array<number> = [];
  sparse[0] = 1;
  sparse[2] = 3;
  const value = {
    date: new Date(1234),
    text: "é\u{1F600}\u{DC00}",
    map: new Map<unknown, unknown>([["a", shared]]),
    set: new Set([1, 2]),
    bytes,
    view: new DataView(bytes.buffer, 1, 2),
    big: 10n ** 20n,
    regex: /a+/giu,
    negativeZero: -0,
    error: new RangeError("too far"),
    blob: new Blob(["hello"], { type: "text/plain" }),
    file: new File(["photo"], "photo.jpg", {
      type: "image/jpeg",
      lastModified: 42,
    }),
    shared,
    sparse,
  };
  const first = launch(data);
  const db = await open(first, "values", 1, (connection) => {
    connection.createObjectStore("items");
  });
  const write = db.transaction("items", "readwrite");
  write.objectStore("items").put(value, "value");
  await finished(write);
  db.close();

  const second = launch(data);
  const again = await open(second, "values");
  const read = (await done(
    again.transaction("items").objectStore("items").get("value"),
  )) as typeof value;
  expect(read.date).toEqual(new Date(1234));
  expect(read.text).toBe("é\u{1F600}\u{DC00}");
  expect(read.map.get("a")).toBe(read.shared);
  expect([...read.set]).toEqual([1, 2]);
  expect([...read.bytes]).toEqual([1, 2, 3, 4]);
  expect(read.view.buffer).toBe(read.bytes.buffer);
  expect(read.view.getUint8(0)).toBe(2);
  expect(read.big).toBe(10n ** 20n);
  expect(read.regex.flags).toBe("giu");
  expect(Object.is(read.negativeZero, -0)).toBe(true);
  expect(read.error).toBeInstanceOf(RangeError);
  expect(read.error.message).toBe("too far");
  expect(read.blob).toBeInstanceOf(Blob);
  expect(read.blob.type).toBe("text/plain");
  expect(await read.blob.text()).toBe("hello");
  expect(read.file).toBeInstanceOf(File);
  expect(read.file.name).toBe("photo.jpg");
  expect(read.file.lastModified).toBe(42);
  expect(await read.file.text()).toBe("photo");
  expect(1 in read.sparse).toBe(false);
  expect(read.sparse).toHaveLength(3);
});

it("throws a DataCloneError for values that cannot be cloned", async () => {
  const data = new HeadlessData();
  const globals = launch(data);
  const db = await open(globals, "clone", 1, (connection) => {
    connection.createObjectStore("items");
  });
  const store = db.transaction("items", "readwrite").objectStore("items");
  expect(() => store.put({ run: () => {} }, 1)).toThrow(
    expect.objectContaining({ name: "DataCloneError" }),
  );
  expect(() => store.put(Symbol("no"), 2)).toThrow(
    expect.objectContaining({ name: "DataCloneError" }),
  );
});

it("keeps nothing from an aborted transaction or a failed upgrade", async () => {
  const data = new HeadlessData();
  const first = launch(data);
  const db = await open(first, "aborts", 1, (connection) => {
    connection.createObjectStore("items").put("kept", 1);
  });
  const write = db.transaction("items", "readwrite");
  write.objectStore("items").put("dropped", 2);
  write.objectStore("items").clear();
  write.abort();
  await expect(finished(write)).rejects.toThrow();
  db.close();
  const upgrade = first.indexedDB.open("aborts", 2);
  upgrade.onupgradeneeded = () => {
    upgrade.result.createObjectStore("extra");
    upgrade.transaction?.abort();
  };
  await expect(done(upgrade)).rejects.toThrow();

  const second = launch(data);
  const again = await open(second, "aborts");
  expect(again.version).toBe(1);
  expect([...again.objectStoreNames]).toEqual(["items"]);
  expect(
    await done(again.transaction("items").objectStore("items").getAll()),
  ).toEqual(["kept"]);
});

it("persists cursor updates, deletes, ranges, clears, renames, and dropped stores", async () => {
  const data = new HeadlessData();
  const first = launch(data);
  const db = await open(first, "edits", 1, (connection) => {
    const items = connection.createObjectStore("items");
    const doomed = connection.createObjectStore("doomed");
    connection.createObjectStore("wiped").put("gone", 1);
    for (let index = 0; index < 10; index++) items.put(index * 10, index);
    doomed.put("bye", 1);
  });
  const write = db.transaction(["items", "wiped"], "readwrite");
  const items = write.objectStore("items");
  items.delete(IDBKeyRange.bound(2, 4));
  const cursorRequest = items.openCursor(IDBKeyRange.lowerBound(7));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (cursor == null) return;
    if (cursor.key === 8) cursor.delete();
    else cursor.update(Number(cursor.value) + 1);
    cursor.continue();
  };
  write.objectStore("wiped").clear();
  write.objectStore("wiped").put("fresh", 2);
  await finished(write);
  db.close();
  await open(first, "edits", 2, (connection, transaction) => {
    connection.deleteObjectStore("doomed");
    transaction.objectStore("items").name = "renamed";
  });

  const second = launch(data);
  const again = await open(second, "edits");
  expect([...again.objectStoreNames]).toEqual(["renamed", "wiped"]);
  const read = again.transaction(["renamed", "wiped"]);
  expect(await done(read.objectStore("renamed").getAllKeys())).toEqual([
    0, 1, 5, 6, 7, 9,
  ]);
  expect(await done(read.objectStore("renamed").get(7))).toBe(71);
  expect(await done(read.objectStore("wiped").getAll())).toEqual(["fresh"]);
  again.close();
  const doomedPrefix = await second.indexedDB.databases();
  expect(doomedPrefix).toEqual([{ name: "edits", version: 2 }]);
});

it("deletes a database that this launch never opened and reports its old version", async () => {
  const data = new HeadlessData();
  const first = launch(data);
  const temporary = await open(first, "temporary", 3, (connection) => {
    connection.createObjectStore("items").put(1, 1);
  });
  temporary.close();

  const second = launch(data);
  const request = second.indexedDB.deleteDatabase("temporary");
  const event = await new Promise<IDBVersionChangeEvent>((resolve) => {
    request.onsuccess = (success) => resolve(success as IDBVersionChangeEvent);
  });
  expect(event.oldVersion).toBe(3);
  expect(await second.indexedDB.databases()).toEqual([]);

  const third = launch(data);
  const fresh = await open(third, "temporary", 1, (connection, _, old) => {
    expect(old).toBe(0);
    expect([...connection.objectStoreNames]).toEqual([]);
  });
  expect(fresh.version).toBe(1);
});

it("fires complete only after the host stored the transaction", async () => {
  const data = new HeadlessData();
  const globals = launch(data, 100);
  const db = await open(globals, "durable", 1, (connection) => {
    connection.createObjectStore("items");
  });
  const write = vi.spyOn(dataStore(data), "write");
  const transaction = db.transaction("items", "readwrite");
  transaction.objectStore("items").put("value", 1);
  let isCompleted = false;
  transaction.oncomplete = () => {
    isCompleted = true;
  };
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(write).toHaveBeenCalledOnce();
  expect(isCompleted).toBe(false);
  expect(() => transaction.objectStore("items")).toThrow(
    expect.objectContaining({ name: "InvalidStateError" }),
  );
  await vi.waitFor(() => {
    expect(isCompleted).toBe(true);
  });
});

it("aborts with the host's error when a commit fails", async () => {
  const data = new HeadlessData();
  const globals = launch(data);
  const db = await open(globals, "failing", 1, (connection) => {
    connection.createObjectStore("items");
  });
  vi.spyOn(dataStore(data), "write").mockImplementation(() => {
    throw new Error("disk full");
  });
  const transaction = db.transaction("items", "readwrite");
  transaction.objectStore("items").put("value", 1);
  await expect(finished(transaction)).rejects.toMatchObject({
    name: "UnknownError",
  });
  vi.restoreAllMocks();
  expect(await done(db.transaction("items").objectStore("items").count())).toBe(
    0,
  );
});

it("opens a large database without reading its records", async () => {
  const data = new HeadlessData();
  const first = launch(data);
  const db = await open(first, "large", 1, (connection) => {
    connection.createObjectStore("items");
  });
  const write = db.transaction("items", "readwrite");
  for (let index = 0; index < 20_000; index++)
    write.objectStore("items").put({ index, text: "x".repeat(100) }, index);
  await finished(write);
  db.close();

  const second = launch(data);
  const store = dataStore(data);
  const read = store.read.bind(store);
  let entriesRead = 0;
  vi.spyOn(store, "read").mockImplementation((...args) => {
    const entries = read(...args);
    entriesRead += entries.length;
    return entries;
  });
  const again = await open(second, "large");
  expect(entriesRead).toBeLessThan(10);
  expect(
    await done(again.transaction("items").objectStore("items").count()),
  ).toBe(20_000);
}, 30_000);
