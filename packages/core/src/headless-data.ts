import type { StatementSync } from "node:sqlite";
import { statfsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Entry, Estimate, StoreOp } from "./web/data-store.ts";

class DataStore {
  private readonly database: DatabaseSync;
  private readonly reads = new Map<string, StatementSync>();

  constructor(path: string) {
    this.database = new DatabaseSync(path);
    this.database.exec(
      "CREATE TABLE IF NOT EXISTS entries (origin TEXT NOT NULL, key BLOB NOT NULL, value BLOB NOT NULL, PRIMARY KEY (origin, key)) WITHOUT ROWID",
    );
  }

  read(
    origin: string,
    lower: Uint8Array,
    upper: Uint8Array,
    limit = -1,
    isReverse = false,
  ): Array<Entry> {
    const order = isReverse ? "DESC" : "ASC";
    const statement =
      this.reads.get(order) ??
      this.database.prepare(
        `SELECT key, value FROM entries WHERE origin = ? AND key >= ? AND key < ? ORDER BY key ${order} LIMIT ?`,
      );
    this.reads.set(order, statement);
    const rows = statement.all(origin, lower, upper, limit);
    return rows.map((row) => [
      Uint8Array.from(row.key as Uint8Array),
      Uint8Array.from(row.value as Uint8Array),
    ]);
  }

  write(origin: string, ops: Array<StoreOp>, isStrict = false): void {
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

  estimate(origin: string): Estimate {
    const row = this.database
      .prepare(
        "SELECT COALESCE(SUM(length(key) + length(value)), 0) AS usage FROM entries WHERE origin = ?",
      )
      .get(origin);
    const disk = statfsSync("/");
    return {
      usage: Number(row?.usage ?? 0),
      quota: Math.floor(disk.blocks * disk.bsize * 0.6),
    };
  }

  close(): void {
    if (this.database.isOpen) this.database.close();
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
