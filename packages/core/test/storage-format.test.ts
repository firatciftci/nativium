import { Buffer } from "node:buffer";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, it } from "vitest";
import type { Cache } from "#web/caches";
import { HeadlessData } from "#headless-data";
import { fileSystemRoot } from "#headless-file-system";
import { deserialize, serialize } from "#web/clone";
import { Request, Response } from "#web/fetch";
import { Blob, File } from "#web/form-data";
import { launch as launchApp } from "@nativium/core/headless";
import type { Globals } from "./storage-host.ts";
import Counter from "./fixtures/Counter.ts";
import { launch } from "./storage-host.ts";

type Golden = { entries: Array<[string, string]>; clone: string };

const GOLDEN = new URL("fixtures/storage-format-1.json", import.meta.url);
const NEWER = {
  name: "NotSupportedError",
  message:
    "The stored data was saved by a newer version of this app (storage format 2; this version reads 1)",
};
const folder = mkdtempSync(path.join(tmpdir(), "sn-format-"));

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
  const request = indexedDB.open("notes", 3);
  request.onupgradeneeded = () => {
    const notes = request.result.createObjectStore("notes", {
      keyPath: "id",
      autoIncrement: true,
    });
    notes.createIndex("tag", "tags", { multiEntry: true });
    request.result.createObjectStore("keys");
  };
  return settled(request);
}

const KEYS = [-1.5, 7, new Date(86_400_000), "é\0a", new Uint8Array([0, 255])];

async function fill(globals: Globals): Promise<void> {
  const db = await openNotes(globals);
  const transaction = db.transaction(["notes", "keys"], "readwrite");
  transaction.objectStore("notes").add({ text: "one", tags: ["a", "b"] });
  transaction.objectStore("notes").add({ text: "two", tags: ["b"] });
  for (const key of [...KEYS, KEYS])
    transaction.objectStore("keys").put("value", key);
  await new Promise((resolve) => {
    transaction.addEventListener("complete", resolve);
  });
  db.close();
  const cache: object = await caches.open("pages");
  await (cache as Cache).put(
    new Request("http://localhost/page?a=1", { headers: { "x-from": "test" } }),
    new Response("cached page", {
      status: 201,
      headers: { "content-type": "text/plain", vary: "accept" },
    }),
  );
}

function rows(file: string): Array<[string, string]> {
  const database = new DatabaseSync(file, { readOnly: true });
  const found = database
    .prepare("SELECT hex(key) AS key, hex(value) AS value FROM entries")
    .all();
  database.close();
  return found.map(({ key, value }) => [String(key), String(value)]);
}

function values(): Record<string, unknown> {
  const buffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  const shared = { name: "shared" };
  const error = new RangeError("too far");
  Object.defineProperty(error, "stack", { value: "RangeError: too far" });
  const exception = new DOMException("no", "DataError");
  return {
    nothing: undefined,
    null: null,
    yes: true,
    no: false,
    number: -0.1,
    bigint: -12_345_678_901_234_567_890n,
    string: "é\u{1F600}\0",
    half: "\u{D83D}",
    objects: [new Object(true), new Object(1), new Object("s"), new Object(2n)],
    date: new Date(1_700_000_000_123),
    expression: /a+/giu,
    buffer,
    view: new Uint16Array(buffer, 2, 2),
    dataView: new DataView(buffer, 1, 3),
    sparse: Object.assign(Array.from({ length: 1 }), { 0: 1, length: 3 }),
    twice: [shared, shared],
    map: new Map<unknown, unknown>([[1, "one"]]),
    set: new Set(["a", 1]),
    error,
    exception,
    blob: new Blob(["blob"], { type: "text/plain" }),
    file: new File(["file"], "a.txt", { type: "text/plain", lastModified: 5 }),
  };
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex").toUpperCase();
}

const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Golden;

it("writes storage format 1 byte for byte, so a change of the format is noticed", async () => {
  const file = path.join(folder, "written.sqlite");
  const data = new HeadlessData(file);
  await fill(launch(data));
  data.close();
  const { entries, clone } = golden;
  expect({ entries: rows(file), clone: hex(serialize(values())) }).toEqual({
    entries,
    clone,
  });
});

it("reads what an engine of storage format 1 saved", async () => {
  const file = path.join(folder, "read.sqlite");
  const database = new DatabaseSync(file);
  database.exec(
    "CREATE TABLE entries (origin TEXT NOT NULL, key BLOB NOT NULL, value BLOB NOT NULL, PRIMARY KEY (origin, key)) WITHOUT ROWID; PRAGMA user_version = 1",
  );
  const insert = database.prepare("INSERT INTO entries VALUES (?, ?, ?)");
  for (const [key, value] of golden.entries)
    insert.run(
      "http://localhost",
      Buffer.from(key, "hex"),
      Buffer.from(value, "hex"),
    );
  database.close();
  const data = new HeadlessData(file);
  const globals = launch(data);
  const db = await openNotes(globals);
  const reading = db.transaction(["notes", "keys"]);
  const [byTag, keys] = await Promise.all([
    settled(reading.objectStore("notes").index("tag").getAll("b")),
    settled(reading.objectStore("keys").getAllKeys()),
  ]);
  expect(byTag).toEqual([
    { id: 1, text: "one", tags: ["a", "b"] },
    { id: 2, text: "two", tags: ["b"] },
  ]);
  const binary = new Uint8Array([0, 255]).buffer;
  const read = [...KEYS.slice(0, 4), binary];
  expect(keys).toEqual([...read, read]);
  const page = await caches.match("http://localhost/page?a=1");
  expect([page?.status, page?.headers.get("vary"), await page?.text()]).toEqual(
    [201, "accept", "cached page"],
  );
  data.close();
  const {
    exception,
    blob,
    file: read1,
    error,
    ...rest
  } = deserialize(
    Uint8Array.from(Buffer.from(golden.clone, "hex")),
  ) as ReturnType<typeof values>;
  const {
    exception: _,
    blob: _blob,
    file: _file,
    error: _error,
    ...expected
  } = values();
  expect(rest).toEqual(expected);
  expect([
    exception,
    error,
    await (blob as Blob).text(),
    (read1 as File).name,
    (read1 as File).lastModified,
  ]).toMatchObject([
    { name: "DataError", message: "no" },
    { name: "RangeError", message: "too far" },
    "blob",
    "a.txt",
    5,
  ]);
});

function plantNewer(file: string): void {
  const database = new DatabaseSync(file);
  database.exec(
    "PRAGMA user_version = 2; INSERT INTO entries VALUES ('http://localhost', x'99', x'01')",
  );
  for (const suffix of ["", "-wal"])
    copyFileSync(file + suffix, `${file}.copy${suffix}`);
  database.close();
  for (const suffix of ["", "-wal"])
    copyFileSync(`${file}.copy${suffix}`, file + suffix);
}

function bytes(file: string): Array<string> {
  return ["", "-wal"].map((suffix) =>
    readFileSync(file + suffix).toString("base64"),
  );
}

it("refuses IndexedDB and Cache Storage of a newer format, and leaves both files as they are", async () => {
  const file = path.join(folder, "newer.sqlite");
  const setup = new DatabaseSync(file);
  setup.exec("PRAGMA journal_mode = WAL");
  setup.close();
  const older = new HeadlessData(file);
  await fill(launch(older));
  older.close();
  plantNewer(file);
  const before = bytes(file);
  expect(before[1]).not.toBe("");
  const data = new HeadlessData(file);
  const { indexedDB } = launch(data);
  for (const attempt of [
    async () => settled(indexedDB.open("notes")),
    async () => settled(indexedDB.deleteDatabase("notes")),
    async () => indexedDB.databases(),
    async () => caches.open("pages"),
    async () => caches.delete("pages"),
    async () => caches.match("http://localhost/page?a=1"),
  ])
    await expect(attempt()).rejects.toMatchObject(NEWER);
  data.close();
  expect(bytes(file)).toEqual(before);
});

it("refuses the file system of a newer format, but not the files an app was launched with", async () => {
  const origins = path.join(fileSystemRoot(), "origins");
  mkdirSync(origins, { recursive: true });
  writeFileSync(path.join(origins, "format"), "2\n");
  const app = launchApp(Counter, { url: "https://app.test/" });
  try {
    await expect(navigator.storage.getDirectory()).rejects.toMatchObject(NEWER);
    expect(readdirSync(origins)).toEqual(["format"]);
    writeFileSync(path.join(origins, "format"), "1\n");
    const root = await navigator.storage.getDirectory();
    await root.getFileHandle("a.txt", { create: true });
    expect(readdirSync(origins)).toHaveLength(2);
  } finally {
    await app.destroy();
    rmSync(path.join(origins, "format"));
  }
});
