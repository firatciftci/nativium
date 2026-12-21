import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";

const here = path.join(import.meta.dirname, "scheduler");

const JOBS = 15_000;

type Read = { sql: string; plan: Array<string> };

function tickReads(plant: string): { ms: number; reads: Array<Read> } {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-tick-"));
  const code = String.raw`
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const ledger = new Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = ledger.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, granted, given, used, cpu, disk) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const kinds = [
      ["gate", "fast mac", "karger"], ["gate", "fast linux", "muktedir"], ["gate", "hosts", "karger"],
      ["fast", "fast mac", "karger"], ["fast", "fast linux", "muktedir"], ["gate", "gate batch", "serok-gate"],
      ["device", "ios", "karger"], ["device", "android", "muktedir"],
    ];
    ledger.db.exec("BEGIN");
    for (let index = 0; index < ${JOBS}; index++) {
      const [klass, base, worker] = index % 5 === 0 ? ["background", "sweep " + (index % 300), index % 2 === 0 ? "karger" : "muktedir"] : kinds[index % kinds.length];
      const workers = 2 + (index % 12);
      const spec = { class: klass, label: base, memory: 6000, workers, devices: [], dims: {}, toolchain: {}, limit: 1800, wait: 1800, command: ["true"] };
      const ended = now - (${JOBS} - index) * 60_000;
      insert.run(JSON.stringify(spec), "done", worker, ended - 400_000, ended - 300_000, ended, 0, 3000 + 700 * workers + (index % 7) * 100, 9000, workers, workers, 100, 500);
    }
    for (let index = 0; index < 10; index++)
      insert.run(JSON.stringify({ class: index % 2 === 0 ? "fast" : "background", label: index % 2 === 0 ? "fast mac" : "sweep " + index, memory: 6000, devices: [], dims: {}, toolchain: {}, limit: 1800, wait: 1800, command: ["true"] }), "queued", null, now, null, null, null, 0, null, null, null, 0, null);
    ledger.db.exec("COMMIT");
    const worker = ledger.db.prepare("INSERT INTO workers (name, host, remote, cpus, dims, toolchain, devices, quarantined, slots, capacity, parts, optional, floor, level, seen) VALUES (?, ?, '', 10, ?, '{}', '{}', '{}', ?, ?, ?, '[]', 0, 100, ?)");
    worker.run("karger", "karger", JSON.stringify({ os: "darwin" }), 4, 20000, JSON.stringify([{ "fast mac": 9000 }, { hosts: 4000 }]), now);
    worker.run("muktedir", "muktedir", JSON.stringify({ os: "linux" }), 3, 19500, JSON.stringify([{ "fast linux": 12000 }]), now);
    worker.run("serok-gate", "serok", JSON.stringify({ os: "darwin", role: "gate" }), 1, 24576, JSON.stringify([{ "gate batch": 300 }]), now);
    const seen = new Set();
    const prepare = ledger.db.prepare.bind(ledger.db);
    ledger.db.prepare = (sql) => {
      seen.add(sql);
      return prepare(sql);
    };
    const runs = [];
    for (let round = 0; round < 5; round++) {
      const started = performance.now();
      ledger.workers();
      ledger.live();
      ledger.live();
      runs.push(performance.now() - started);
    }
    ledger.db.prepare = prepare;
    const reads = [...seen]
      .filter((sql) => /\bjobs\b/.test(sql))
      .map((sql) => ({ sql, plan: prepare("EXPLAIN QUERY PLAN " + sql).all().map(({ detail }) => detail) }));
    process.stdout.write(JSON.stringify({ ms: Math.min(...runs), reads }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { ms: number; reads: Array<Read> };
}

function faults(reads: Array<Read>): Array<string> {
  const found: Array<string> = [];
  for (const { sql, plan } of reads) {
    if (plan.includes("SCAN jobs"))
      found.push(`scans every row of jobs: ${sql}`);
    if (sql.includes("state != 'done'")) continue;
    if (!/\bLIMIT\b/.test(sql))
      found.push(`reads history without a LIMIT: ${sql}`);
    if (plan.some((step) => step.startsWith("USE TEMP B-TREE FOR ORDER BY")))
      found.push(
        `sorts history outside its index, so its LIMIT can't stop the read: ${sql}`,
      );
  }
  return found;
}

function migratedIndexes(): { indexes: Array<string>; plan: Array<string> } {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-tick-"));
  const code = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const old = new Ledger(${JSON.stringify(state)});
    old.db.exec("DROP INDEX done_kind; DROP INDEX by_worker; DROP INDEX done_plan; ALTER TABLE jobs DROP COLUMN plan; ALTER TABLE jobs DROP COLUMN killed; ALTER TABLE jobs DROP COLUMN queued; ALTER TABLE jobs DROP COLUMN live; ALTER TABLE jobs DROP COLUMN fence; PRAGMA user_version = 10");
    old.db.close();
    const ledger = new Ledger(${JSON.stringify(state)});
    const seen = [];
    const prepare = ledger.db.prepare.bind(ledger.db);
    ledger.db.prepare = (sql) => {
      seen.push(sql);
      return prepare(sql);
    };
    ledger.planOf("fast mac");
    ledger.db.prepare = prepare;
    const indexes = prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'jobs' AND sql IS NOT NULL ORDER BY name").all().map(({ name }) => name);
    const plan = prepare("EXPLAIN QUERY PLAN " + seen[0]).all().map(({ detail }) => detail);
    process.stdout.write(JSON.stringify({ indexes, plan }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
    }),
  ) as { indexes: Array<string>; plan: Array<string> };
}

describe("the coordinator's tick", () => {
  it("migrates a schema 10 ledger, which has no plan column and none of the history indexes, into one whose plan lookups read through done_plan, since the indexes are built after the migration adds the columns they name", ({
    expect,
  }) => {
    const { indexes, plan } = migratedIndexes();
    expect(indexes).toEqual(["by_worker", "done_kind", "done_plan", "live"]);
    expect(plan).toEqual([expect.stringMatching(/USING INDEX done_plan/)]);
  }, 60_000);

  it("reads the ledger on a ledger ten times today's size through indexes alone, every history query stopping at its LIMIT in index order, with a generous wall-clock backstop, and the control without the indexes scans every row", ({
    expect,
  }) => {
    const kept = tickReads("");
    const planted = tickReads("unindexed");
    expect(kept.reads.length).toBeGreaterThanOrEqual(5);
    expect(faults(kept.reads)).toEqual([]);
    expect(kept.ms).toBeLessThan(1000);
    expect(faults(planted.reads)).toContainEqual(
      expect.stringMatching(/^scans every row of jobs: /),
    );
  }, 120_000);
});
