import { DEV_ACTIVITY } from "nativium/internal/hosts";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { devShell } from "#cli/build";
import { withToken } from "#core/dev/token";
import { adbPath, adb as runAdb } from "./adb.ts";
import { isEventually, startDev, suiteExit, target } from "./device.ts";
import { simctl } from "./simctl.ts";

const root = path.resolve(import.meta.dirname, "..");
const app = path.join(root, "apps/counter");
const { platform, name: device, udid = "", serial = "" } = target();
const isIos = platform === "ios";
const local = isIos ? "items" : "entries";

const NEWER =
  "NotSupportedError: The stored data was saved by a newer version of this app (storage format 2; this version reads 1)";
const READY = 'document.querySelector(".count") != null';
const RAISE = "abs(-9223372036854775808 + 0 * length(key))";

const HELPERS = `
globalThis.settle = (request) => new Promise((resolve) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => resolve(request.error.name);
});
globalThis.openNotes = () => new Promise((resolve) => {
  const request = indexedDB.open("notes", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("notes");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => resolve(request.error.name);
});
globalThis.ended = (transaction) => new Promise((resolve) => {
  transaction.oncomplete = () => resolve("complete");
  transaction.onabort = () => resolve(transaction.error.name);
});
globalThis.putNote = async (key, durability = "default") => {
  const transaction = (await openNotes()).transaction("notes", "readwrite", { durability });
  transaction.objectStore("notes").put("note " + key, key);
  return ended(transaction);
};
globalThis.fillNotes = async (count) => {
  const transaction = (await openNotes()).transaction("notes", "readwrite");
  for (let key = 0; key < count; key++)
    transaction.objectStore("notes").put("note ".padEnd(300, "x"), 1000 + key);
  return ended(transaction);
};
globalThis.countNotes = async () => {
  const db = await openNotes();
  return typeof db === "string" ? db : settle(db.transaction("notes").objectStore("notes").count());
};
globalThis.readNotes = async () => {
  const db = await openNotes();
  if (typeof db === "string") return "open " + db;
  const transaction = db.transaction("notes");
  const end = ended(transaction);
  const request = transaction.objectStore("notes").getAll();
  const read = await new Promise((resolve) => {
    request.onsuccess = () => resolve(String(request.result.length));
    request.onerror = (event) => { event.preventDefault(); resolve("failed"); };
  });
  return read === "failed" ? end : read;
};
globalThis.item = (key) => {
  try { return String(localStorage.getItem(key)); } catch (error) { return "threw " + error.message; }
};
true;`;

const SYNCS = String.raw`
#include <fcntl.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static void note(const char *how, int file) {
  char path[1024];
  const char *log = getenv("SYNC_LOG");
  if (log == NULL || fcntl(file, F_GETPATH, path) != 0) return;
  int out = open(log, O_WRONLY | O_APPEND | O_CREAT, 0644);
  dprintf(out, "%s %s\n", how, path);
  close(out);
}
static int planted_fcntl(int file, int command, ...) {
  va_list arguments;
  va_start(arguments, command);
  void *argument = va_arg(arguments, void *);
  va_end(arguments);
  int result = fcntl(file, command, argument);
  if (command == F_FULLFSYNC) note("full", file);
  if (command == F_BARRIERFSYNC) note("barrier", file);
  return result;
}
static int planted_fsync(int file) {
  int result = fsync(file);
  note("fsync", file);
  return result;
}
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *with, *what; } swaps[] = {
  { planted_fcntl, fcntl },
  { planted_fsync, fsync },
};
`;

const results: Array<[string, boolean]> = [];

function check(name: string, isPassing: boolean, got: unknown = ""): void {
  results.push([name, isPassing]);
  process.stdout.write(
    `${isPassing ? "ok" : "FAILED"} ${name}${isPassing ? "" : ` (${String(got)})`}\n`,
  );
}

const dev = await startDev(app, {
  launch: [platform],
  on: device,
  ready: READY,
});
const { id } = await devShell(app, platform);

async function evaluate(code: string): Promise<unknown> {
  return dev.drive("eval", [code], device);
}

function adb(...args: Array<string>): string {
  return runAdb(serial, args);
}

const origin = String(await evaluate("location.origin"));

function container(name: string): string {
  return simctl(["get_app_container", udid, id, name]).trim();
}

const ENGINE = `${origin} cache`;

function fileOf(scope: string): string {
  if (!isIos) {
    const digest = createHash("sha256")
      .update(scope)
      .digest("hex")
      .slice(0, 24);
    if (scope === ENGINE) return `no_backup/nativium-${digest}.db`;
    return `databases/nativium-${scope === origin ? "" : "data-"}${digest}.db`;
  }
  const name = scope.replaceAll(
    /[^\dA-Z]/gi,
    (character) =>
      `%${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
  const folder =
    scope === ENGINE
      ? path.join(
          container("groups").split("\t", 2).at(1) ?? container("data"),
          "Library/Nativium",
          id,
          "Engine",
        )
      : path.join(
          container("data"),
          "Library/Application Support/Nativium/Storage",
        );
  return path.join(folder, `${name}.sqlite`);
}

const files = { local: fileOf(origin), data: fileOf(`${origin} data`) };

function sql(file: string, text: string): string {
  const input = `.timeout 5000\n${text}\n`;
  return isIos
    ? execFileSync("sqlite3", ["-bail", file], { input, encoding: "utf8" })
    : runAdb(serial, ["shell", "run-as", id, "sqlite3", "-bail", file], {
        input,
      });
}

function tool(...args: Array<string>): string {
  const [command = "", ...rest] = args;
  return isIos
    ? execFileSync(command, rest, { encoding: "utf8", stdio: "pipe" })
    : adb("shell", "run-as", id, ...args);
}

function sessions(): string {
  return tool(
    "sh",
    "-c",
    "'cat no_backup/dev.nativium.session.*.json 2>/dev/null || true'",
  );
}

function clearPage(file: string, page: number, from: number, to: number): void {
  if (page <= 1 || Number.isNaN(page))
    throw new Error(`no page to damage in ${file}`);
  const size = Number(sql(file, "PRAGMA page_size;"));
  tool(
    "dd",
    "if=/dev/zero",
    `of=${file}`,
    "bs=8",
    `count=${String((Math.min(to, size) - from) / 8)}`,
    `seek=${String(((page - 1) * size + from) / 8)}`,
    "conv=notrunc",
  );
  tool("cp", file, `${file}.planted`);
}

function damage(file: string, query: string): void {
  sql(file, "PRAGMA wal_checkpoint(TRUNCATE);");
  clearPage(file, Number(sql(file, query)), 0, 8);
}

function damageForWrites(file: string): void {
  sql(file, "PRAGMA wal_checkpoint(TRUNCATE);");
  if (!isIos) {
    clearPage(file, 2, 0, Infinity);
    return;
  }
  const bytes = tool("od", "-An", "-tu1", "-j32", "-N4", file)
    .trim()
    .split(/\s+/)
    .map(Number);
  clearPage(file, Buffer.from(bytes).readUInt32BE(), 8, Infinity);
}

function lost(file: string): string {
  const kept = `${file}.damaged/${path.posix.basename(file)}`;
  try {
    tool("cmp", "-l", `${file}.planted`, kept);
    return "";
  } catch (error) {
    const bytes = String((error as { stdout?: unknown }).stdout ?? "");
    return `${String(error)}\n${bytes.slice(0, 1000)}\n${tool("ls", "-lR", path.posix.dirname(file))}`;
  } finally {
    tool("rm", "-rf", `${file}.planted`, `${file}.damaged`);
  }
}

function checkKept(name: string, damaged: Array<string>): void {
  const problems = damaged
    .map((file) => lost(file))
    .filter((each) => each !== "");
  check(name, problems.length === 0, problems.join("\n"));
}

function plantFull(file: string, table: string): void {
  sql(
    file,
    `CREATE TABLE planted (id INTEGER PRIMARY KEY AUTOINCREMENT);
INSERT INTO planted VALUES (9223372036854775807);
CREATE TRIGGER planted_full BEFORE INSERT ON ${table} BEGIN INSERT INTO planted VALUES (NULL); END;`,
  );
}

function freeSpace(file: string): void {
  sql(file, "DROP TRIGGER planted_full; DROP TABLE planted;");
}

function plantUnreadable(file: string, table: string, rows: string): void {
  sql(
    file,
    `ALTER TABLE ${table} RENAME TO planted;
CREATE VIEW ${table} AS SELECT ${table === "entries" && file === files.local ? "rowid, " : ""}key, CASE WHEN ${rows} THEN ${RAISE} ELSE value END AS value FROM planted;`,
  );
}

function makeReadable(file: string, table: string): void {
  sql(file, `DROP VIEW ${table}; ALTER TABLE planted RENAME TO ${table};`);
}

async function stop(): Promise<void> {
  if (isIos) simctl(["terminate", udid, id]);
  else adb("shell", "am", "force-stop", id);
  await delay(500);
}

async function start(): Promise<void> {
  const server = withToken(dev.url);
  if (isIos) simctl(["launch", udid, id, "-nativiumServer", server]);
  else
    adb(
      "shell",
      "am",
      "start",
      "-n",
      `${id}/${DEV_ACTIVITY}`,
      "--es",
      "nativiumServer",
      server,
      "--es",
      "nativiumDevice",
      device,
    );
  if (
    !(await isEventually(
      async () =>
        (await evaluate(`globalThis.isOld == null && ${READY}`)) === true,
    ))
  )
    throw new Error("the app didn't come back after a relaunch");
  await evaluate(HELPERS);
}

async function relaunch(): Promise<void> {
  await evaluate("globalThis.isOld = true");
  await stop();
  await start();
}

async function syncsOf(
  writes: ReadonlyArray<readonly [string, string]>,
): Promise<Array<string>> {
  const folder = mkdtempSync(path.join(os.tmpdir(), "nativium-syncs-"));
  const log = path.join(folder, "log");
  writeFileSync(log, "");
  const wal = `${path.basename(files.data)}-wal`;
  const seen = async (code: string): Promise<string> => {
    const from = readFileSync(log, "utf8").length;
    const end = await evaluate(code);
    if (end !== "complete") throw new Error(`${code} ended ${String(end)}`);
    await delay(1000);
    const lines = readFileSync(log, "utf8").slice(from).split("\n");
    const found = lines
      .filter((line) => line.includes(wal))
      .map(
        (line) =>
          /\b(?:full|barrier|fsync|fdatasync)\b/.exec(line)?.[0] ?? line,
      );
    return found.join(" ") || "none";
  };
  const measure = async (): Promise<Array<string>> => {
    const out: Array<string> = [];
    for (const [key, durability] of writes)
      out.push(await seen(`putNote("${key}", "${durability}")`));
    return out;
  };
  try {
    if (isIos) {
      const source = path.join(folder, "syncs.c");
      const library = path.join(folder, "syncs.dylib");
      writeFileSync(source, SYNCS);
      execFileSync("xcrun", [
        "--sdk",
        "iphonesimulator",
        "clang",
        "-dynamiclib",
        "-target",
        "arm64-apple-ios26.0-simulator",
        "-o",
        library,
        source,
      ]);
      const planted = {
        SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: library,
        SIMCTL_CHILD_SYNC_LOG: log,
      };
      Object.assign(process.env, planted);
      try {
        await relaunch();
      } finally {
        for (const name of Object.keys(planted))
          Reflect.deleteProperty(process.env, name);
      }
      return await measure();
    }
    const pid = adb("shell", "pidof", id).trim();
    const trace = spawn(
      adbPath(),
      [
        "-s",
        serial,
        "shell",
        "su",
        "0",
        "strace",
        "-f",
        "-y",
        "-e",
        "trace=fsync,fdatasync",
        "-p",
        pid,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const ended = once(trace, "close");
    let output = "";
    for (const stream of [trace.stdout, trace.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        output += String(chunk);
        writeFileSync(log, output);
      });
    try {
      if (!(await isEventually(() => output.includes("attached"), 20_000)))
        throw new Error(`strace didn't attach: ${output}`);
      return await measure();
    } finally {
      adb("shell", "su", "0", "pkill", "-INT", "strace");
      await ended;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function hide(): void {
  if (isIos) simctl(["launch", udid, "com.apple.Preferences"]);
  else adb("shell", "input", "keyevent", "KEYCODE_HOME");
}

try {
  await evaluate(HELPERS);
  for (const key of [1, 2, 3]) await evaluate(`putNote(${key})`);
  await evaluate('localStorage.setItem("kept", "yes")');
  check(
    "three notes are stored",
    await isEventually(async () => (await evaluate("countNotes()")) === 3),
  );

  const full = isIos ? "full" : "fdatasync";
  const syncs = await syncsOf([
    ["a", "relaxed"],
    ["b", "strict"],
    ["c", "default"],
    ["d", "strict"],
    ["e", "relaxed"],
  ]);
  check(
    "only a strict transaction waits until the disk has its records",
    syncs.join(",") === `none,${full},none,${full},none`,
    syncs.join(","),
  );
  await relaunch();
  await evaluate(
    `openNotes().then((db) => { const transaction = db.transaction("notes", "readwrite"); transaction.objectStore("notes").delete(IDBKeyRange.bound("a", "e")); return ended(transaction); })`,
  );

  const long = '"aé€😀".repeat(60_000)';
  const odd: Array<[string, string]> = [
    ["ending in half a surrogate pair", String.raw`"a\ud83d"`],
    ["with half a surrogate pair in the middle", String.raw`"a\ud83db"`],
    ["with a NUL in the middle", String.raw`"a\0b"`],
    [
      "over 512 KiB ending in half a surrogate pair",
      String.raw`${long} + "\ud83d"`,
    ],
  ];
  await evaluate(String.raw`localStorage.setItem("odd\ud83d", "a key"); true`);
  for (const [index, [, code]] of odd.entries())
    await evaluate(`localStorage.setItem("odd ${index}", ${code}); true`);
  const count = `SELECT count(*) FROM ${local} WHERE key LIKE 'odd %';`;
  await isEventually(
    () => sql(files.local, count).trim() === String(odd.length),
    20_000,
  );
  await relaunch();
  const oddKey = await evaluate(
    String.raw`(() => { const got = localStorage.getItem("odd\ud83d"); localStorage.removeItem("odd\ud83d"); return got; })()`,
  );
  check(
    "localStorage keeps a key ending in half a surrogate pair",
    oddKey === "a key",
    oddKey,
  );
  for (const [index, [name, code]] of odd.entries()) {
    const got = await evaluate(
      `(() => { const got = localStorage.getItem("odd ${index}") ?? "", want = ${code}; const at = Math.max(0, want.length - 3); return got === want ? "same" : got.length + " of " + want.length + ": " + Array.from({ length: 6 }, (_, i) => got.charCodeAt(at + i).toString(16)).join(" "); })()`,
    );
    check(`localStorage keeps a value ${name}`, got === "same", got);
    await evaluate(`localStorage.removeItem("odd ${index}"); true`);
  }

  await relaunch();
  plantUnreadable(files.data, "entries", "1");
  const opened = await evaluate("readNotes()");
  makeReadable(files.data, "entries");
  check(
    "a SQLite error on the schema fails the open",
    opened === "open UnknownError",
    opened,
  );
  await relaunch();
  const kept = await evaluate("countNotes()");
  check("the notes are there on the next launch", kept === 3, kept);

  await evaluate("globalThis.isOld = true");
  await stop();
  for (const file of [files.data, files.local]) {
    sql(file, "PRAGMA wal_checkpoint(TRUNCATE);");
    tool("rm", "-f", `${file}-wal`, `${file}-shm`);
  }
  await start();
  const alone = `${String(await evaluate("countNotes()"))} ${String(await evaluate('item("kept")'))}`;
  check("files without a -wal beside them open", alone === "3 yes", alone);

  await relaunch();
  const last = "key = (SELECT max(key) FROM planted WHERE key < x'03')";
  plantUnreadable(files.data, "entries", last);
  const read = await evaluate("readNotes()");
  makeReadable(files.data, "entries");
  check(
    "a SQLite error after the first records fails the read",
    read === "UnknownError",
    read,
  );

  await relaunch();
  plantFull(files.data, "entries");
  const refused = await evaluate("putNote(4)");
  freeSpace(files.data);
  check(
    "a full disk aborts the transaction with QuotaExceededError",
    refused === "QuotaExceededError",
    refused,
  );

  plantFull(files.local, local);
  await evaluate('localStorage.setItem("queued", "first")');
  await delay(1000);
  await evaluate('localStorage.setItem("queued", "second")');
  await evaluate('localStorage.removeItem("kept")');
  await delay(1000);
  const alive = await evaluate('item("queued")');
  check("the app runs on with a full disk", alive === "second", alive);
  const stored = `SELECT key || '=' || value FROM ${local} WHERE key IN ('queued', 'kept');`;
  const before = sql(files.local, stored).trim();
  check("nothing is stored on a full disk", before === "kept=yes", before);
  freeSpace(files.local);
  check(
    "the queued writes are stored once space returns",
    await isEventually(
      () => sql(files.local, stored).trim() === "queued=second",
      20_000,
    ),
    sql(files.local, stored).trim(),
  );

  plantFull(files.local, local);
  const failed = Date.now();
  await evaluate('localStorage.setItem("queued", "third")');
  await delay(500);
  freeSpace(files.local);
  await evaluate('localStorage.setItem("queued", "fourth")');
  const isStored = await isEventually(
    () => sql(files.local, stored).trim() === "queued=fourth",
    20_000,
  );
  const took = Date.now() - failed;
  check(
    "a new write is stored at once after a failed one, before the retry at 5 s",
    isStored && took < 4500,
    `${took} ms`,
  );

  await relaunch();
  plantUnreadable(files.local, local, "1");
  const unread = [
    await evaluate('item("queued")'),
    await evaluate('item("queued")'),
  ];
  makeReadable(files.local, local);
  check(
    "localStorage reports a SQLite error on every read until it can read",
    unread.every((value) => String(value).includes("integer overflow")),
    unread.join(", "),
  );
  const again = await evaluate('item("queued")');
  check("localStorage reads again afterward", again === "fourth", again);

  await evaluate("fillNotes(400)");
  await evaluate('localStorage.setItem("kept", "again")');
  await isEventually(
    () => sql(files.local, stored).includes("kept=again"),
    20_000,
  );
  await evaluate("globalThis.isOld = true");
  await stop();
  for (const file of [files.data, files.local]) tool("chmod", "0", file);
  await start();
  const closed = [
    await evaluate("readNotes()"),
    await evaluate('item("kept")'),
  ].map(String);
  await stop();
  for (const file of [files.data, files.local]) tool("chmod", "600", file);
  await start();
  const reopened = [
    await evaluate("readNotes()"),
    await evaluate('item("kept")'),
  ].join(",");
  check(
    "files that can't be opened yet fail the reads, and keep what they hold",
    closed[0] === "open UnknownError" &&
      closed[1]?.includes("open") === true &&
      reopened === "403,again",
    `${closed.join(",")}, then ${reopened}`,
  );

  const firstPage = (table: string): string =>
    `SELECT rootpage FROM sqlite_master WHERE name = '${table}';`;
  for (const [name, page, expected] of [
    ["the first page", firstPage("entries"), "0"],
    [
      "a page in the middle",
      "SELECT page_count / 2 FROM pragma_page_count;",
      "UnknownError",
    ],
  ] as const) {
    await evaluate("fillNotes(400)");
    await evaluate("globalThis.isOld = true");
    await stop();
    damage(files.data, page);
    await start();
    const got = await evaluate("readNotes()");
    await relaunch();
    const next = await evaluate("readNotes()");
    await evaluate("putNote(1)");
    await relaunch();
    const count = await evaluate("countNotes()");
    check(
      `IndexedDB starts empty after damage in ${name}, and works again`,
      [got, next, count].join(",") === `${expected},0,1`,
      [got, next, count].join(","),
    );
    checkKept(`the file with damage in ${name} is kept beside the new one`, [
      files.data,
    ]);
  }

  await evaluate("globalThis.isOld = true");
  await stop();
  damage(files.local, firstPage(local));
  await start();
  const emptied = await evaluate('item("kept")');
  await evaluate('localStorage.setItem("kept", "new")');
  await isEventually(
    () => sql(files.local, stored).includes("kept=new"),
    20_000,
  );
  await relaunch();
  const renewed = await evaluate('item("kept")');
  check(
    "localStorage starts empty after damage, and works again",
    emptied === "null" && renewed === "new",
    `${String(emptied)}, then ${String(renewed)}`,
  );
  checkKept("the damaged localStorage file is kept beside the new one", [
    files.local,
  ]);

  if (!isIos)
    await evaluate('localStorage.setItem("last", "z".repeat(30_000)); true');
  await evaluate(
    'for (let index = 0; index < 50; index++) localStorage.setItem("page" + index, "x".repeat(3000)); for (let index = 25; index < 50; index++) localStorage.removeItem("page" + index); localStorage.setItem("kept", "carried"); true',
  );
  await isEventually(
    () => sql(files.local, stored).includes("kept=carried"),
    20_000,
  );
  await evaluate("globalThis.isOld = true");
  await stop();
  damageForWrites(files.local);
  await start();
  const whole = Number(await evaluate("localStorage.length"));
  await evaluate('localStorage.setItem("last", "y".repeat(9000)); true');
  const lastRows = `SELECT count(*) FROM ${local} WHERE key = 'last' AND length(value) = 9000;`;
  await isEventually(() => sql(files.local, lastRows).trim() === "1", 20_000);
  await relaunch();
  const carried = await evaluate(
    '[localStorage.length, localStorage.getItem("last")?.length, localStorage.getItem("kept")].join(" ")',
  );
  check(
    "a write that meets damage which reads don't carries every item over",
    whole > 25 && carried === `${isIos ? whole + 1 : whole} 9000 carried`,
    `${whole}, then ${String(carried)}`,
  );
  checkKept("the file that a write found damaged is kept beside the new one", [
    files.local,
  ]);
  const leftovers = tool("ls", "-a", path.posix.dirname(files.local))
    .split(/\s+/)
    .filter((name) => /\.(?:carried|damag)/.test(name));
  check(
    "nothing of the file that carried the items is left",
    leftovers.length === 0,
    leftovers.join(" "),
  );

  for (const [name, key, value] of [
    ["a value that fills the quota", "large", 4_999_985],
    ["a key of 3,000,000 characters", "k".repeat(3_000_000), 1000],
  ] as const) {
    const code = `"aé€".repeat(2_000_000).slice(0, ${value})`;
    const at = key.length > 10 ? `"k".repeat(${key.length})` : `"${key}"`;
    await evaluate(
      `localStorage.clear(); localStorage.setItem("empty", ""); localStorage.setItem(${at}, ${code}); true`,
    );
    const size = `SELECT count(*) FROM ${local} WHERE length(value) = ${value} AND length(key) = ${key.length};`;
    if (!(await isEventually(() => sql(files.local, size).trim() === "1")))
      throw new Error(`${name} was never stored`);
    await relaunch();
    const got = await evaluate(
      `(() => { try { return [localStorage.length, localStorage.getItem("empty") === "", localStorage.getItem(${at}) === ${code}].join(); } catch (error) { return "threw " + error.message; } })()`,
    );
    check(
      `localStorage reads ${name} after a relaunch`,
      got === "2,true,true",
      got,
    );
    sql(files.local, `DELETE FROM ${local};`);
    await relaunch();
  }

  if (isIos) {
    const folder = path.join(
      simctl(["get_app_container", udid, id, "data"]).trim(),
      "Library/Caches",
    );
    await evaluate('sessionStorage.setItem("under", "an alert"); true');
    await evaluate('setTimeout(() => alert("open"), 100); true');
    await delay(2000);
    hide();
    const isSaved = await isEventually(
      () =>
        readdirSync(folder).some(
          (name) =>
            name.startsWith("dev.nativium.session.") &&
            readFileSync(path.join(folder, name), "utf8").includes("an alert"),
        ),
      10_000,
    );
    check("sessionStorage is saved when the app hides under an alert", isSaved);
    await stop();
  } else {
    const didReload = async (): Promise<boolean> => {
      await evaluate(
        "globalThis.isOld = true; setTimeout(() => location.reload(), 200); true",
      );
      await delay(1000);
      return isEventually(
        async () =>
          (await evaluate(`globalThis.isOld == null && ${READY}`)) === true,
        30_000,
      );
    };
    if (!(await didReload())) throw new Error("the app didn't reload");
    await evaluate("globalThis.isOld = true");
    await stop();
    const caches = tool("ls", "no_backup")
      .split(/\s+/)
      .filter((name) => /^nativium-[\da-f]{24}\.db$/.test(name))
      .map((name) => `no_backup/${name}`);
    if (caches.length < 2)
      throw new Error(
        "the page and the service workers should each have a cache database",
      );
    for (const file of caches) damage(file, firstPage("entries"));
    await start();
    const pid = adb("shell", "pidof", id).trim();
    const isBack = await didReload();
    await delay(2000);
    let after = "none";
    try {
      after = adb("shell", "pidof", id).trim();
    } catch {}
    check(
      "the app reloads with a damaged cache database",
      isBack && after === pid,
      `back: ${isBack}, process ${pid} then ${after}`,
    );
    await stop();
    checkKept(
      "the damaged cache databases are kept beside the new ones",
      caches,
    );
  }
  await start();

  const hiding: Array<[string, number, number]> = [
    ["right after the app hides", 0, 0],
  ];
  if (!isIos)
    hiding.push(["after 2 seconds of work in the handler", 2000, 6000]);
  for (const [name, busy, wait] of hiding) {
    await relaunch();
    await evaluate(`
      document.addEventListener("visibilitychange", () => {
        const end = Date.now() + ${busy};
        while (Date.now() < end);
        localStorage.setItem("visibilitychange", "${busy}");
        sessionStorage.setItem("visibilitychange", "${busy} in the session");
        void putNote("hidden ${busy}");
      });
      addEventListener("pagehide", () => {
        localStorage.setItem("pagehide", "${busy}");
        globalThis.isHidden = true;
      });
      globalThis.isOld = true;`);
    hide();
    if (
      wait === 0 &&
      !(await isEventually(
        async () => (await evaluate("globalThis.isHidden === true")) === true,
      ))
    )
      throw new Error("the page never heard that the app hid");
    await delay(wait);
    if (!isIos)
      check(
        `sessionStorage is saved with what the page stored as it hid, ${name}`,
        await isEventually(
          () => sessions().includes(`${busy} in the session`),
          5000,
        ),
        sessions(),
      );
    await stop();
    await start();
    const saved = await evaluate(
      '[item("visibilitychange"), item("pagehide")].join()',
    );
    check(
      `localStorage keeps what the page saved when it was killed ${name} (a guard: passed before the fix)`,
      saved === `${busy},${busy}`,
      saved,
    );
    if (wait === 0) continue;
    const note = await evaluate(
      `openNotes().then((db) => settle(db.transaction("notes").objectStore("notes").count("hidden ${busy}")))`,
    );
    check(
      `IndexedDB keeps what the page saved when it was killed ${name} (a guard: passed before the fix)`,
      note === 1,
      note,
    );
  }

  await evaluate(`
    globalThis.isOld = true;
    caches.open("order").then((cache) => {
      for (let index = 0; index < 1000; index++)
        for (const value of ["older", "newer"])
          void cache.put("/" + index, new Response(value));
      setTimeout(() => location.reload(), 0);
    });`);
  await isEventually(
    async () =>
      (await evaluate(`globalThis.isOld == null && ${READY}`)) === true,
    30_000,
  );
  const cached = await evaluate(
    'caches.open("order").then((cache) => cache.matchAll()).then((all) => Promise.all(all.map((found) => found.text()))).then((all) => [all.length, ...new Set(all)].join())',
  );
  check(
    "Cache Storage keeps every write the page didn't await, in order, when it reloads at once",
    cached === "1000,newer",
    cached,
  );

  const leave = async (isFull: boolean): Promise<[unknown, unknown]> => {
    await relaunch();
    await evaluate(`openNotes().then((db) => {
      addEventListener("pagehide", () => {
        const transaction = db.transaction("notes", "readwrite");
        const store = transaction.objectStore("notes");
        for (let key = 1000; key < 1200; key++) {
          const reading = store.get(key);
          reading.onsuccess = () => store.put(reading.result + " read", key);
        }
        for (const type of ["complete", "abort"])
          transaction.addEventListener(type, () => localStorage.setItem("ends", localStorage.getItem("ends") + type));
        localStorage.setItem("ends", "left ");
      });
    })`);
    if (isFull) plantFull(files.data, "entries");
    await evaluate(
      'globalThis.isOld = true; localStorage.removeItem("ends"); setTimeout(() => location.reload(), 200); true',
    );
    if (
      !(await isEventually(
        async () =>
          (await evaluate(`globalThis.isOld == null && ${READY}`)) === true,
        30_000,
      ))
    )
      throw new Error("the app didn't reload");
    if (isFull) freeSpace(files.data);
    await evaluate(HELPERS);
    return [
      await evaluate(
        'openNotes().then((db) => settle(db.transaction("notes").objectStore("notes").getAll(IDBKeyRange.bound(1000, 1199)))).then((all) => [...new Set(all.map((note) => note.split(" read").length - 1))].join())',
      ),
      await evaluate('item("ends")'),
    ];
  };

  await evaluate(HELPERS);
  await evaluate("fillNotes(200)");
  const [once] = await leave(false);
  check(
    "IndexedDB keeps 200 writes that each wait for a read, begun as the page leaves",
    once === "1",
    once,
  );
  const [still, ends] = await leave(true);
  check(
    "those writes don't complete when the disk is full",
    still === "1" && (ends === "left " || ends === "left abort"),
    `written ${String(still)} times, ${String(ends)}`,
  );

  if (isIos) {
    const folder = path.dirname(files.local);
    await evaluate("globalThis.isOld = true");
    await stop();
    renameSync(folder, `${folder} aside`);
    writeFileSync(folder, "");
    await start();
    const without = await evaluate('item("kept")');
    check(
      "storage fails while its folder can't be made",
      String(without).startsWith("threw"),
      without,
    );
    rmSync(folder);
    const made = [
      await evaluate('localStorage.setItem("made", "yes"); item("made")'),
      await evaluate("putNote(1)"),
    ].join(", ");
    check(
      "the storage folder is made again without a restart once it can be",
      made === "yes, complete" &&
        (await isEventually(
          () =>
            existsSync(files.local) &&
            sql(files.local, `SELECT key FROM ${local};`).trim() === "made",
        )),
      made,
    );
    await evaluate("globalThis.isOld = true");
    await stop();
    rmSync(folder, { recursive: true });
    renameSync(`${folder} aside`, folder);
    await start();
  }

  await relaunch();
  await evaluate(
    'localStorage.setItem("kept", "before"); navigator.storage.getDirectory().then((root) => root.getFileHandle("kept", { create: true })).then(() => true)',
  );
  const notes = await evaluate("countNotes()");
  await isEventually(
    () => sql(files.local, stored).includes("kept=before"),
    20_000,
  );
  const databases = [files.local, files.data, fileOf(ENGINE)];
  const opfs = isIos
    ? path.join(
        container("data"),
        "Library/Application Support/Nativium/FileSystem/format",
      )
    : "files/Nativium/FileSystem/format";
  const label = (format: number): void => {
    for (const file of databases)
      sql(
        file,
        `.dbconfig no_ckpt_on_close on\nPRAGMA user_version = ${format};`,
      );
    if (isIos) writeFileSync(opfs, String(format));
    else tool("sh", "-c", `'echo ${format} > ${opfs}'`);
  };
  const sums = (): string =>
    tool("cksum", ...databases.flatMap((file) => [file, `${file}-wal`]), opfs);
  await evaluate("globalThis.isOld = true");
  await stop();
  label(2);
  const planted = sums();
  await start();
  check("the app starts when a newer version saved all it stores", true);
  const answers = await evaluate(`Promise.all([
    async () => localStorage.length,
    async () => new Promise((resolve, reject) => {
      const request = indexedDB.open("notes");
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    }),
    async () => caches.keys(),
    async () => navigator.storage.getDirectory(),
  ].map((call) => call().then(() => "read", (error) => error.name + ": " + error.message))).then((all) => [...new Set(all)].join(" | "))`);
  check(
    "what a newer version saved is refused with NotSupportedError",
    answers === NEWER,
    answers,
  );
  await delay(7000);
  await evaluate("globalThis.isOld = true");
  await stop();
  const left = sums();
  check(
    "no byte of what a newer version saved changes, in the files or their -wal",
    left === planted && !/^\S+ 0 .*-wal$/mu.test(planted),
    `${planted}\n${left}`,
  );
  label(1);
  await start();
  const back = `${String(await evaluate('item("kept")'))} ${String(await evaluate("countNotes()"))}`;
  check(
    "the newer version still has everything",
    back === `before ${String(notes)}`,
    back,
  );

  if (isIos) {
    const copy = path.join(container("data"), "Library/Cookies/nativium.plist");
    const formatOf = (): string =>
      tool("plutil", "-extract", "format", "raw", copy).trim();
    const setFormat = (format: string): void => {
      tool("plutil", "-replace", "format", "-integer", format, copy);
    };
    const isSignedIn = async (): Promise<boolean> =>
      String(await evaluate("document.cookie")).includes("signed=in");
    const leave = async (): Promise<void> => {
      await evaluate("globalThis.isOld = true");
      hide();
      await delay(3000);
      await stop();
    };
    const isInAfterStepBack = async (): Promise<boolean> => {
      await leave();
      setFormat("2");
      await start();
      return isSignedIn();
    };
    const isInAfterUpdate = async (): Promise<boolean> => {
      await delay(7000);
      await evaluate("globalThis.isOld = true");
      await stop();
      if (existsSync(copy) && formatOf() === "2") setFormat("1");
      await start();
      return isSignedIn();
    };
    await evaluate('document.cookie = "signed=in; max-age=3600"');
    await isEventually(
      () => readFileSync(copy).includes("signed") && formatOf() === "1",
      20_000,
    );
    const stays = [await isInAfterStepBack(), await isInAfterUpdate()].join(
      ", ",
    );
    check(
      "a person stays signed in when they step back to an older version and update again",
      stays === "true, true",
      stays,
    );
    await leave();
    rmSync(copy);
    await start();
    const isAlone = await isSignedIn();
    check("a missing copy of the cookies signs nobody out", isAlone, isAlone);
    await isEventually(() => existsSync(copy), 20_000);
    const isBefore = await isInAfterStepBack();
    await evaluate('document.cookie = "signed=in; max-age=0"');
    const after = [isBefore, await isInAfterUpdate()].join(", ");
    check(
      "a person who signs out in the older version stays signed out after the update",
      after === "true, false",
      after,
    );
  }
} finally {
  await dev.close();
  try {
    await stop();
  } catch {}
  if (!isIos) adb("reverse", "--remove-all");
}
process.exitCode = suiteExit(results);
