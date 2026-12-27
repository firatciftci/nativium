import { Buffer } from "node:buffer";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeadlessData, sqliteStorage } from "#headless-data";
import type { Globals } from "./storage-host.ts";
import { launch } from "./storage-host.ts";

const NOTES = 400;
const folder = mkdtempSync(path.join(tmpdir(), "sn-recovery-"));
const reported = vi.spyOn(console, "warn");

beforeEach(() => {
  reported.mockImplementation(() => {});
});

afterEach(() => {
  reported.mockReset();
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("failed")),
    );
  });
}

async function openNotes({ indexedDB }: Globals): Promise<IDBDatabase> {
  const request = indexedDB.open("notes", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("notes");
  };
  return settled(request);
}

async function putNotes(globals: Globals, text: string): Promise<void> {
  const db = await openNotes(globals);
  const transaction = db.transaction("notes", "readwrite");
  for (let key = 0; key < NOTES; key++)
    transaction.objectStore("notes").put(text.repeat(100), key);
  await new Promise((resolve, reject) => {
    transaction.addEventListener("complete", resolve);
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("aborted")),
    );
  });
}

async function countNotes(globals: Globals): Promise<number> {
  const db = await openNotes(globals);
  const notes = db.transaction("notes").objectStore("notes");
  const found = await settled(notes.getAll());
  return found.length;
}

function plant(file: string, sql: string): void {
  const database = new DatabaseSync(file);
  database.exec(sql);
  database.close();
}

function damagePage(file: string, query: string): void {
  const database = new DatabaseSync(file);
  const page = Number(Object.values(database.prepare(query).get() ?? {})[0]);
  const size = Number(
    database.prepare("PRAGMA page_size").get()?.page_size ?? 0,
  );
  database.close();
  const bytes = readFileSync(file);
  bytes.fill(0, (page - 1) * size, (page - 1) * size + 8);
  writeFileSync(file, bytes);
}

const FULL = {
  plant: (
    table: string,
  ) => `CREATE TABLE planted (id INTEGER PRIMARY KEY AUTOINCREMENT);
INSERT INTO planted VALUES (9223372036854775807);
CREATE TRIGGER planted_full BEFORE INSERT ON ${table} BEGIN INSERT INTO planted VALUES (NULL); END;`,
  remove: "DROP TRIGGER planted_full; DROP TABLE planted;",
};

const FAULTS: Record<string, (file: string, table: string) => () => void> = {
  "a full disk": (file, table) => {
    plant(file, FULL.plant(table));
    return () => plant(file, FULL.remove);
  },
  "a lock": (file) => {
    const other = new DatabaseSync(file);
    other.exec("BEGIN EXCLUSIVE");
    return () => other.close();
  },
  "an I/O error": (file) => {
    mkdirSync(`${file}-journal`);
    return () => rmdirSync(`${file}-journal`);
  },
  "a file that can't be opened yet": (file) => {
    chmodSync(file, 0);
    return () => chmodSync(file, 0o600);
  },
};

const ROOT = "SELECT rootpage FROM sqlite_master WHERE name = ";

it.each([
  [
    "isn't a database anymore",
    (file: string) => writeFileSync(file, Buffer.alloc(9000, 7)),
  ],
  [
    "lost the first page of its table",
    (file: string) => damagePage(file, `${ROOT}'entries'`),
  ],
])(
  "starts IndexedDB empty when its file %s, and keeps the newest damaged file",
  async (name, damage) => {
    const file = path.join(folder, `${name}.sqlite`);
    for (const round of ["first", "second"]) {
      const before = new HeadlessData(file);
      await putNotes(launch(before), round);
      before.close();
      damage(file);
      const damaged = readFileSync(file);
      const data = new HeadlessData(file);
      const globals = launch(data);
      expect(await countNotes(globals)).toBe(0);
      expect(reported).toHaveBeenCalledOnce();
      expect(reported.mock.calls[0]?.[0]).toContain("starts empty");
      reported.mockClear();
      await putNotes(globals, "new");
      data.close();
      const next = new HeadlessData(file);
      expect(await countNotes(launch(next))).toBe(NOTES);
      next.close();
      const kept = path.join(`${file}.damaged`, path.basename(file));
      expect(readFileSync(kept).equals(damaged)).toBe(true);
    }
    expect(
      readdirSync(folder)
        .filter((entry) => entry.startsWith(name))
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual([`${name}.sqlite`, `${name}.sqlite.damaged`]);
    expect(readdirSync(`${file}.damaged`)).toEqual([`${name}.sqlite`]);
  },
);

it("moves the newest records in the -wal with the damaged file, also after a crash between the two", () => {
  const file = path.join(folder, "logged.sqlite");
  const setup = sqliteStorage(file);
  setup.set("a", "1");
  setup.close();
  const writing = new DatabaseSync(file);
  writing.exec("PRAGMA journal_mode = WAL; UPDATE items SET value = 2");
  const log = readFileSync(`${file}-wal`);
  expect(log.byteLength).toBeGreaterThan(0);
  const aside = `${file}.damaging`;
  mkdirSync(aside);
  copyFileSync(file, path.join(aside, "logged.sqlite"));
  writing.close();
  rmSync(file);
  writeFileSync(`${file}-wal`, log);
  const storage = sqliteStorage(file);
  expect(storage.load()).toBe("{}");
  storage.close();
  expect(existsSync(aside)).toBe(false);
  const kept = sqliteStorage(path.join(`${file}.damaged`, "logged.sqlite"));
  expect(kept.load()).toBe('{"a":"2"}');
  kept.close();
});

it("fails a read that meets damage later on, saves nothing more, and starts empty on the next launch", async () => {
  const file = path.join(folder, "later.sqlite");
  const before = new HeadlessData(file);
  await putNotes(launch(before), "old");
  before.close();
  damagePage(file, "SELECT page_count / 2 FROM pragma_page_count");
  const data = new HeadlessData(file);
  const globals = launch(data);
  await expect(countNotes(globals)).rejects.toMatchObject({
    name: "AbortError",
  });
  await expect(putNotes(globals, "new")).rejects.toMatchObject({
    name: "UnknownError",
  });
  data.close();
  expect(reported).toHaveBeenCalledOnce();
  const next = new HeadlessData(file);
  expect(await countNotes(launch(next))).toBe(0);
  next.close();
});

it.each(Object.entries(FAULTS))(
  "keeps every IndexedDB record through %s",
  async (name, fault) => {
    if (name.includes("opened") && process.getuid?.() === 0) return;
    const file = path.join(folder, `${name.replaceAll("/", "")}.sqlite`);
    const before = new HeadlessData(file);
    await putNotes(launch(before), "old");
    before.close();
    const mend = fault(file, "entries");
    const failing = new HeadlessData(file);
    await expect(putNotes(launch(failing), "new")).rejects.toThrow();
    failing.close();
    mend();
    const data = new HeadlessData(file);
    expect(await countNotes(launch(data))).toBe(NOTES);
    data.close();
    expect(readdirSync(folder)).not.toContain(`${path.basename(file)}.damaged`);
    expect(reported).not.toHaveBeenCalled();
  },
);

it("starts localStorage empty when its file is damaged, also while the app runs", () => {
  const file = path.join(folder, "local.sqlite");
  const storage = sqliteStorage(file);
  storage.set("a", "1");
  storage.close();
  damagePage(file, `${ROOT}'items'`);
  const damaged = sqliteStorage(file);
  expect(damaged.load()).toBe("{}");
  damaged.set("b", "2");
  damaged.close();
  writeFileSync(file, Buffer.alloc(9000, 7));
  const writing = sqliteStorage(file);
  writing.set("c", "3");
  expect(writing.swap("c", "3", "4")).toBe(true);
  expect(writing.load()).toBe('{"c":"4"}');
  writing.close();
  expect(reported).toHaveBeenCalledTimes(2);
});

function damageFreeList(file: string): void {
  const bytes = readFileSync(file);
  const size = bytes.readUInt16BE(16);
  const trunk = bytes.readUInt32BE(32);
  bytes.writeUInt32BE(0xff_ff_ff_ff, (trunk - 1) * size + 4);
  writeFileSync(file, bytes);
}

function plantItems(file: string): Array<string> {
  const storage = sqliteStorage(file);
  for (let index = 0; index < 50; index++)
    storage.set(`key${index}`, "x".repeat(3000));
  for (let index = 25; index < 50; index++) storage.set(`key${index}`, null);
  const keys = keysOf(storage);
  storage.close();
  return keys;
}

function keysOf(storage: ReturnType<typeof sqliteStorage>): Array<string> {
  return Object.keys(JSON.parse(storage.load()) as object).toSorted((a, b) =>
    a.localeCompare(b),
  );
}

it.each(["set", "swap"] as const)(
  "carries every item over when a %s meets damage that reads don't",
  (method) => {
    const file = path.join(folder, `free ${method}.sqlite`);
    const keys = plantItems(file);
    damageFreeList(file);
    const storage = sqliteStorage(file);
    if (method === "set") storage.set("last", "y".repeat(9000));
    else expect(storage.swap("last", null, "y".repeat(9000))).toBe(true);
    storage.close();
    expect(reported.mock.calls[0]?.[0]).toContain("carried over");
    const next = sqliteStorage(file);
    expect(keysOf(next)).toEqual([...keys, "last"]);
    next.close();
    expect(existsSync(`${file}.carried`)).toBe(false);
  },
);

it("carries the items that the app still has when the damaged file can't be read", () => {
  const file = path.join(folder, "live.sqlite");
  const keys = plantItems(file);
  const storage = sqliteStorage(file);
  storage.load();
  storage.set("key0", null);
  expect(storage.swap("key1", "x".repeat(3000), "swapped")).toBe(true);
  writeFileSync(file, Buffer.alloc(9000, 7));
  storage.set("last", "1");
  storage.close();
  const next = sqliteStorage(file);
  expect(keysOf(next)).toEqual([...keys.slice(1), "last"]);
  expect((JSON.parse(next.load()) as Record<string, string>).key1).toBe(
    "swapped",
  );
  next.close();
});

it("keeps both files when a move that was finished left its folder", () => {
  const file = path.join(folder, "left.sqlite");
  const storage = sqliteStorage(file);
  storage.set("a", "new");
  storage.close();
  mkdirSync(`${file}.damaging`);
  writeFileSync(path.join(`${file}.damaging`, "left.sqlite"), "damaged");
  const next = sqliteStorage(file);
  expect(next.load()).toBe('{"a":"new"}');
  next.close();
  const kept = path.join(`${file}.damaged`, "left.sqlite");
  expect(readFileSync(kept, "utf8")).toBe("damaged");
});

it("puts the carried items in place after a crash during the move", () => {
  const file = path.join(folder, "between.sqlite");
  const carried = sqliteStorage(`${file}.carried`);
  carried.set("a", "1");
  carried.close();
  mkdirSync(`${file}.damaging`);
  writeFileSync(file, "damaged");
  const storage = sqliteStorage(file);
  expect(storage.load()).toBe('{"a":"1"}');
  storage.close();
  const kept = path.join(`${file}.damaged`, "between.sqlite");
  expect(readFileSync(kept, "utf8")).toBe("damaged");
});

it.each(Object.entries(FAULTS))(
  "keeps localStorage through %s",
  (name, fault) => {
    if (name.includes("opened") && process.getuid?.() === 0) return;
    const file = path.join(folder, `local ${name.replaceAll("/", "")}.sqlite`);
    const before = sqliteStorage(file);
    before.set("a", "1");
    before.close();
    const mend = fault(file, "items");
    const failing = sqliteStorage(file);
    expect(() => failing.set("b", "2")).toThrow();
    failing.close();
    mend();
    const after = sqliteStorage(file);
    expect(after.load()).toBe('{"a":"1"}');
    after.close();
    expect(readdirSync(folder)).not.toContain(`${path.basename(file)}.damaged`);
  },
);
