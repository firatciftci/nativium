import { existsSync, mkdirSync, renameSync, rmSync, statfsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { HostStorage } from "#host";
import type { Entry, Estimate, StoreOp } from "./web/data-store.ts";
import { isNewerFormat } from "./web/data-store.ts";

export const STORAGE_FORMAT = 1;
const DAMAGE = new Set([11, 26]);
const LABEL = `PRAGMA user_version = ${STORAGE_FORMAT}`;

export function checkFormat(format: number): void {
  if (format > STORAGE_FORMAT)
    throw new DOMException(
      `The stored data was saved by a newer version of this app (storage format ${format}; this version reads ${STORAGE_FORMAT})`,
      "NotSupportedError",
    );
}

function formatOf(path: string): number {
  if (!existsSync(path)) return 0;
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const row = database.prepare("PRAGMA user_version").get();
    return Number(row?.user_version);
  } finally {
    database.close();
  }
}

function openDatabase(path: string, create: string): DatabaseSync {
  const format = formatOf(path);
  checkFormat(format);
  const database = new DatabaseSync(path);
  if (format === 0)
    database.exec(["BEGIN IMMEDIATE", create, LABEL, "COMMIT"].join("; "));
  return database;
}

function isDamaged(error: unknown): boolean {
  const code = Number(Reflect.get(new Object(error), "errcode"));
  return DAMAGE.has(code % 256);
}

export class Database {
  private readonly path: string;
  private readonly create: string;
  private opened: DatabaseSync | null = null;

  constructor(path: string, create: string) {
    this.path = path;
    this.create = create;
  }

  private get aside(): string {
    return `${this.path}.damaging`;
  }

  private get damaged(): string {
    return `${this.path}.damaged`;
  }

  private get carried(): string {
    return `${this.path}.carried`;
  }

  private setAside(): void {
    const kept = path.join(this.aside, path.basename(this.path));
    if (!existsSync(kept) && existsSync(this.path)) renameSync(this.path, kept);
    if (!existsSync(this.path)) {
      if (existsSync(`${this.path}-wal`))
        renameSync(`${this.path}-wal`, `${kept}-wal`);
      rmSync(`${this.path}-shm`, { force: true });
      if (existsSync(this.carried)) renameSync(this.carried, this.path);
    }
    rmSync(this.damaged, { recursive: true, force: true });
    renameSync(this.aside, this.damaged);
  }

  private drop(): void {
    this.close();
    this.opened = null;
  }

  get connection(): DatabaseSync {
    if (this.opened != null) return this.opened;
    if (existsSync(this.aside)) this.setAside();
    this.opened = openDatabase(this.path, this.create);
    return this.opened;
  }

  recovering<T>(
    body: () => T,
    canStartAgain = true,
    carry: (next: Database) => void = () => {},
  ): T {
    try {
      return body();
    } catch (error) {
      if (!isDamaged(error)) throw error;
    }
    this.drop();
    try {
      return body();
    } catch (error) {
      if (!isDamaged(error)) throw error;
      rmSync(this.carried, { force: true });
      const next = new Database(this.carried, this.create);
      try {
        carry(next);
      } finally {
        next.close();
        this.drop();
      }
      const isCarried = existsSync(this.carried);
      mkdirSync(this.aside, { recursive: true });
      this.setAside();
      console.warn(
        `[nativium] ${this.path} is damaged, so it was moved to ${this.damaged}, and ${isCarried ? "all items were carried over" : "the storage starts empty"}`,
        error,
      );
      if (!canStartAgain) throw error;
      return body();
    }
  }

  close(): void {
    if (this.opened?.isOpen === true) this.opened.close();
  }
}

export function sqliteStorage(
  path: string,
): HostStorage & { close: () => void } {
  const database = new Database(
    path,
    "CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  let version = 0;
  let live: Map<string, string> | null = null;
  const stored = (): Map<string, string> =>
    new Map(
      database.connection
        .prepare("SELECT key, value FROM items")
        .all()
        .map((row) => [String(row.key), String(row.value)]),
    );
  const carry = (next: Database): void => {
    let items = live;
    try {
      items = stored();
    } catch (error) {
      if (!isDamaged(error)) throw error;
    }
    if (items == null) return;
    const { connection } = next;
    connection.exec("BEGIN");
    const put = connection.prepare("INSERT INTO items VALUES (?, ?)");
    for (const [key, value] of items) put.run(key, value);
    connection.exec("COMMIT");
  };
  const recovering = <T>(body: () => T): T =>
    database.recovering(body, true, carry);
  const run = (sql: string, ...values: Array<string>): number =>
    recovering(() =>
      Number(database.connection.prepare(sql).run(...values).changes),
    );
  const keep = (key: string, value: string | null): void => {
    if (value == null) live?.delete(key);
    else live?.set(key, value);
  };
  const save = (sql: string, ...values: Array<string>): void => {
    version++;
    try {
      run(sql, ...values);
    } catch (error) {
      if (!isNewerFormat(error)) throw error;
    }
  };
  return {
    load: () => {
      live = recovering(stored);
      return JSON.stringify(Object.fromEntries(live));
    },
    set: (key, value) => {
      if (value == null) save("DELETE FROM items WHERE key = ?", key);
      else
        save(
          "INSERT INTO items (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
          key,
          value,
        );
      keep(key, value);
    },
    swap: (key, from, to) => {
      if (from == null && to == null)
        return recovering(
          () =>
            database.connection
              .prepare("SELECT 1 FROM items WHERE key = ?")
              .get(key) == null,
        );
      const changes =
        from == null
          ? run(
              "INSERT OR IGNORE INTO items (key, value) VALUES (?, ?)",
              key,
              to ?? "",
            )
          : to == null
            ? run("DELETE FROM items WHERE key = ? AND value = ?", key, from)
            : run(
                "UPDATE items SET value = ? WHERE key = ? AND value = ?",
                to,
                key,
                from,
              );
      if (changes === 0) return false;
      keep(key, to);
      version++;
      return true;
    },
    clear: () => {
      save("DELETE FROM items");
      live?.clear();
    },
    version: () => version,
    close: () => {
      database.close();
    },
  };
}

class DataStore {
  private readonly store: Database;
  private isOpened = false;
  private damage: unknown = null;

  constructor(path: string) {
    this.store = new Database(
      path,
      "CREATE TABLE IF NOT EXISTS entries (origin TEXT NOT NULL, key BLOB NOT NULL, value BLOB NOT NULL, PRIMARY KEY (origin, key)) WITHOUT ROWID",
    );
  }

  private get database(): DatabaseSync {
    return this.store.connection;
  }

  private using<T>(body: () => T): T {
    if (this.damage != null) throw this.damage;
    if (!this.isOpened) {
      this.store.recovering(() =>
        this.database.prepare("SELECT key FROM entries LIMIT 1").get(),
      );
      this.isOpened = true;
    }
    try {
      return this.store.recovering(body, false);
    } catch (error) {
      if (isDamaged(error)) this.damage = error;
      throw error;
    }
  }

  private apply(origin: string, ops: Array<StoreOp>, isStrict: boolean): void {
    const put = this.database.prepare(
      "INSERT OR REPLACE INTO entries (origin, key, value) VALUES (?, ?, ?)",
    );
    const remove = this.database.prepare(
      "DELETE FROM entries WHERE origin = ? AND key = ?",
    );
    const range = this.database.prepare(
      "DELETE FROM entries WHERE origin = ? AND key >= ? AND key < ?",
    );
    this.database.exec(
      isStrict
        ? "PRAGMA synchronous = FULL; PRAGMA fullfsync = 1"
        : "PRAGMA synchronous = NORMAL; PRAGMA fullfsync = 0",
    );
    this.database.exec("BEGIN");
    try {
      for (const op of ops) {
        if (op.type === "put") put.run(origin, op.key, op.value);
        else if (op.type === "delete") remove.run(origin, op.key);
        else range.run(origin, op.lower, op.upper);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  read(
    origin: string,
    lower: Uint8Array,
    upper: Uint8Array,
    limit = -1,
    isReverse = false,
  ): Array<Entry> {
    const order = isReverse ? "DESC" : "ASC";
    const rows = this.using(() =>
      this.database
        .prepare(
          `SELECT key, value FROM entries WHERE origin = ? AND key >= ? AND key < ? ORDER BY key ${order} LIMIT ?`,
        )
        .all(origin, lower, upper, limit),
    );
    return rows.map((row) => [
      Uint8Array.from(row.key as Uint8Array),
      Uint8Array.from(row.value as Uint8Array),
    ]);
  }

  write(origin: string, ops: Array<StoreOp>, isStrict = false): void {
    this.using(() => {
      this.apply(origin, ops, isStrict);
    });
  }

  estimate(origin: string): Estimate {
    const row = this.using(() =>
      this.database
        .prepare(
          "SELECT COALESCE(SUM(length(key) + length(value)), 0) AS usage FROM entries WHERE origin = ?",
        )
        .get(origin),
    );
    const disk = statfsSync("/");
    return {
      usage: Number(row?.usage ?? 0),
      quota: Math.floor(disk.blocks * disk.bsize * 0.6),
    };
  }

  close(): void {
    this.store.close();
  }
}

let storeOf: (data: HeadlessData) => DataStore;

export class HeadlessData {
  static {
    storeOf = (data) => data.#store;
  }

  readonly #store: DataStore;

  constructor(path = ":memory:") {
    this.#store = new DataStore(path);
  }

  close(): void {
    this.#store.close();
  }
}

export function dataStore(data: HeadlessData): DataStore {
  return storeOf(data);
}
