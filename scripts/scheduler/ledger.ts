import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  partOf as fastPart,
  makespan,
  workersFor as partWorkers,
} from "#scripts/fast-plan";
import type { Offer } from "./devices.ts";
import { DEVICE_MEMORY } from "./limits.ts";
import {
  AGING,
  CANCELED,
  isPlanted,
  LIMIT_GRACE,
  refuseLiveLedger,
  scale,
  seconds,
  WORKER_TTL,
} from "./shared.ts";

const SCHEMA = 16;
const MIGRATIONS: Record<number, string> = {
  15: "ALTER TABLE jobs ADD COLUMN fence TEXT;",
  14: "ALTER TABLE jobs ADD COLUMN live INTEGER;",
  13: "ALTER TABLE jobs ADD COLUMN queued INTEGER;",
  12: "ALTER TABLE jobs ADD COLUMN killed INTEGER;",
  11: "ALTER TABLE jobs ADD COLUMN plan TEXT;",
  10: isPlanted("keep-unsampled")
    ? ""
    : "UPDATE jobs SET peak = 0 WHERE worker = 'muktedir' AND exit = 137 AND ended - started < 15000 AND peak > json_extract(spec, '$.memory');",
  2: "ALTER TABLE jobs ADD COLUMN peak INTEGER NOT NULL DEFAULT 0;",
  3: "",
  4: "",
  5: "",
  6: "",
  7: "ALTER TABLE jobs ADD COLUMN cpu INTEGER NOT NULL DEFAULT 0; ALTER TABLE jobs ADD COLUMN load REAL;",
  8: "ALTER TABLE jobs ADD COLUMN granted INTEGER; ALTER TABLE jobs ADD COLUMN given INTEGER; ALTER TABLE jobs ADD COLUMN preempted INTEGER; ALTER TABLE jobs ADD COLUMN lost INTEGER;",
  9: "ALTER TABLE jobs ADD COLUMN disk INTEGER; ALTER TABLE jobs ADD COLUMN used INTEGER; ALTER TABLE workers ADD COLUMN free INTEGER; ALTER TABLE workers ADD COLUMN total INTEGER; CREATE TABLE IF NOT EXISTS reclaims (worker TEXT NOT NULL, checkout TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (worker, checkout, at));",
};
const OVERSIZED_LIMIT = 300;
const TAIL_DAYS = 7;
const GATE_SAMPLES = 10;
const MEASURED_RUNS = 5;
const CPU_RUNS = 10;
const FAST_IDLE = 600;
const DEFAULT_CORES = 2;
export const KEEP_AGING = 300;
const KEEP_WINDOW = 6 * 3600;
export const DISK_MARGIN = 10_000;
export const DISK_FOOTPRINT = 8000;
const DISK_SHARE = 0.25;

export function partOf(label: string): string {
  return label.startsWith("compile-hosts") ? "hosts" : label;
}

export function fitFor(
  { fits, gateFits }: Pick<Worker, "fits" | "gateFits">,
  { class: klass, label }: Pick<Job, "class" | "label">,
): Fit | undefined {
  const part = partOf(label);
  return klass === "gate" ? (gateFits?.[part] ?? fits[part]) : fits[part];
}

export const BATCH = "gate batch";

export type Preemptions = {
  count: number;
  lost: number;
  kinds: Array<{ class: Class; part: string; count: number; lost: number }>;
  jobs: Array<{ id: number; label: string; gate: number; lost: number }>;
};

export type Head = {
  id: number;
  head: string;
  driver: string;
  state: "queued" | "batched" | "done";
  batch: number | null;
  submitted: number;
  result: string | null;
  exit: number | null;
};

export const CLASSES = ["gate", "fast", "device", "background"] as const;
export type Class = (typeof CLASSES)[number];

export type Spec = {
  label: string;
  class: Class;
  dims: Record<string, string>;
  devices: Array<string>;
  checkout: string | null;
  commit: string | null;
  tree: string | null;
  staged: Array<string> | null;
  toolchain: Record<string, string>;
  pins?: Record<string, string>;
  canary?: boolean;
  token?: string;
  limit: number;
  memory: number;
  workers: number | null;
  command: Array<string>;
  env: Record<string, string>;
  nice: number;
  wait: number;
  origin: Origin | null;
  fitted: boolean;
  skipped: Array<string>;
  canceled?: { by: string; reason: string };
};

export type Origin = {
  host: string;
  user: string;
  pid: number;
  agent?: string | null;
};

export type State = "queued" | "running" | "stopping" | "done";

export type Job = Spec & {
  id: number;
  state: State;
  worker: string | null;
  attempt: number;
  submitted: number;
  started: number | null;
  exit: number | null;
  uploaded: number;
  size: number;
  declared: number;
  cpu: number;
  granted: number | null;
  given: number | null;
  preempted: number | null;
  lost: number | null;
  disk: number | null;
  queued: number | null;
  live: number | null;
  fence?: Fence | null;
  isHeld?: boolean;
  held?: string;
  isReleasing?: boolean;
  isLent?: boolean;
  longest?: number | null;
  plan?: Array<number> | null;
};

export type Reported = {
  id: number;
  attempt: number;
  memory?: number;
  checkout?: string | null;
  why?: string;
  since?: number;
};

export type Fence = { worker: string; attempt: number; since: number };

export type Dispatched = Job & { fit?: string };

export type Disk = { free: number; total: number };

export type Worker = {
  name: string;
  host: string;
  remote: string;
  cpus: number;
  dims: Record<string, string>;
  toolchain: Record<string, string>;
  devices: Record<string, Offer>;
  quarantined: Record<string, string>;
  slots: number;
  capacity: number;
  level: number;
  seen: number;
  parts: Array<Record<string, number>>;
  optional: Array<string>;
  floor: number;
  estimates: Record<string, number>;
  floors: Record<string, number>;
  fastKeep: number;
  fastIdle: boolean;
  fits: Record<string, Fit>;
  gateFits?: Record<string, Fit>;
  gateSlots: number;
  reserve: number;
  reserveSource: string;
  lends: boolean;
  disk: Disk | null;
  footprints: Record<string, number>;
  cores: Record<string, number>;
  diskFloor: number;
  diskSource: string;
};

type Point = {
  id: number;
  workers: number;
  peak: number;
  files?: number | null;
};

type Fit = {
  base: number;
  cost: number;
  widest: number;
  count: number;
  widths: number;
  killed: Point | null;
  tail: number;
  tailJob: number | null;
  bands?: { coldFiles: number; warmTail: number };
};

export const EXCLUSIVE: Record<string, string> = {
  coresimulator: "ios",
  adb: "android",
};

export const MINIMUM_LEVEL = 40;

type Row = Record<string, string | number | null>;

function toJob(row: Row): Job {
  const spec = JSON.parse(String(row.spec)) as Omit<
    Spec,
    "devices" | "skipped"
  > & { devices?: Array<string>; skipped?: Array<string> };
  return {
    ...spec,
    devices: spec.devices ?? [],
    workers: spec.workers ?? null,
    origin: spec.origin ?? null,
    fitted: spec.fitted,
    skipped: spec.skipped ?? [],
    id: Number(row.id),
    state: row.state as State,
    worker: row.worker == null ? null : String(row.worker),
    attempt: Number(row.attempt),
    submitted: Number(row.submitted),
    started: row.started == null ? null : Number(row.started),
    exit: row.exit == null ? null : Number(row.exit),
    uploaded: Number(row.uploaded),
    size: Number(row.size),
    declared: spec.memory,
    cpu: Number(row.cpu ?? 0),
    granted: row.granted == null ? null : Number(row.granted),
    given: row.given == null ? null : Number(row.given),
    preempted: row.preempted == null ? null : Number(row.preempted),
    lost: row.lost == null ? null : Number(row.lost),
    disk: row.disk == null ? null : Number(row.disk),
    queued: row.queued == null ? null : Number(row.queued),
    live: row.live == null ? null : Number(row.live),
    fence: row.fence == null ? null : (JSON.parse(String(row.fence)) as Fence),
  };
}

function toWorker(row: Row): Worker {
  return {
    name: String(row.name),
    host: String(row.host),
    remote: String(row.remote),
    cpus: Number(row.cpus),
    dims: JSON.parse(String(row.dims)) as Record<string, string>,
    toolchain: JSON.parse(String(row.toolchain)) as Record<string, string>,
    devices: JSON.parse(String(row.devices)) as Record<string, Offer>,
    quarantined: JSON.parse(String(row.quarantined)) as Record<string, string>,
    slots: Number(row.slots),
    capacity: Number(row.capacity),
    level: Number(row.level),
    seen: Number(row.seen),
    parts: JSON.parse(String(row.parts)) as Array<Record<string, number>>,
    optional: JSON.parse(String(row.optional)) as Array<string>,
    floor: Number(row.floor),
    estimates: {},
    floors: {},
    fastKeep: 0,
    fastIdle: false,
    fits: {},
    lends: true,
    gateSlots: 0,
    reserve: 0,
    reserveSource: "",
    disk:
      row.free == null || row.total == null
        ? null
        : { free: Number(row.free), total: Number(row.total) },
    footprints: {},
    cores: {},
    diskFloor: 0,
    diskSource: "",
  };
}

export class Ledger {
  readonly db: DatabaseSync;
  readonly idsFile: string;
  splitFlag: string | null = null;

  constructor(state: string) {
    refuseLiveLedger(state);
    mkdirSync(state, { recursive: true });
    this.idsFile = path.join(state, "job-ids");
    this.db = new DatabaseSync(path.join(state, "ledger.db"));
    const { user_version: version } = this.db
      .prepare("PRAGMA user_version")
      .get() as { user_version: number };
    if (version !== SCHEMA) this.migrate(version);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY,
        spec TEXT NOT NULL,
        state TEXT NOT NULL,
        worker TEXT,
        attempt INTEGER NOT NULL DEFAULT 0,
        submitted INTEGER NOT NULL,
        started INTEGER,
        ended INTEGER,
        exit INTEGER,
        uploaded INTEGER NOT NULL DEFAULT 0,
        size INTEGER NOT NULL DEFAULT 0,
        peak INTEGER NOT NULL DEFAULT 0,
        cpu INTEGER NOT NULL DEFAULT 0,
        load REAL,
        granted INTEGER,
        given INTEGER,
        used INTEGER,
        plan TEXT,
        preempted INTEGER,
        lost INTEGER,
        disk INTEGER,
        killed INTEGER,
        queued INTEGER,
        live INTEGER,
        fence TEXT
      );
      CREATE TABLE IF NOT EXISTS chunks (
        job INTEGER NOT NULL,
        start INTEGER NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (job, start)
      );
      CREATE INDEX IF NOT EXISTS live ON jobs (state) WHERE state != 'done';
      ${
        isPlanted("unindexed")
          ? "DROP INDEX IF EXISTS done_kind; DROP INDEX IF EXISTS by_worker; DROP INDEX IF EXISTS done_plan;"
          : "CREATE INDEX IF NOT EXISTS done_kind ON jobs (json_extract(spec, '$.class'), json_extract(spec, '$.label'), id) WHERE state = 'done'; CREATE INDEX IF NOT EXISTS by_worker ON jobs (worker, id); CREATE INDEX IF NOT EXISTS done_plan ON jobs (json_extract(spec, '$.label'), id) WHERE state = 'done' AND plan IS NOT NULL;"
      }
      CREATE TABLE IF NOT EXISTS workers (
        name TEXT PRIMARY KEY,
        host TEXT NOT NULL,
        remote TEXT NOT NULL,
        cpus INTEGER NOT NULL,
        dims TEXT NOT NULL,
        toolchain TEXT NOT NULL,
        devices TEXT NOT NULL,
        quarantined TEXT NOT NULL,
        slots INTEGER NOT NULL,
        capacity INTEGER NOT NULL,
        parts TEXT NOT NULL,
        optional TEXT NOT NULL DEFAULT '[]',
        floor INTEGER NOT NULL,
        level INTEGER NOT NULL,
        seen INTEGER NOT NULL,
        free INTEGER,
        total INTEGER
      );
      CREATE TABLE IF NOT EXISTS reclaims (
        worker TEXT NOT NULL,
        checkout TEXT NOT NULL,
        size INTEGER NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (worker, checkout, at)
      );
      CREATE TABLE IF NOT EXISTS heads (
        id INTEGER PRIMARY KEY,
        head TEXT NOT NULL,
        driver TEXT NOT NULL,
        state TEXT NOT NULL,
        batch INTEGER,
        submitted INTEGER NOT NULL,
        result TEXT,
        exit INTEGER
      );
    `);
    this.carryWorkers();
  }

  private issued(): number {
    if (isPlanted("ids-in-ledger")) return 0;
    try {
      return Number(readFileSync(this.idsFile, "utf8")) || 0;
    } catch {
      return 0;
    }
  }

  carryWorkers(): void {
    const columns = (table: string): Array<string> =>
      (
        this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
        }>
      ).map(({ name }) => name);
    const before = columns("workers_before");
    if (before.length === 0) return;
    const kept = columns("workers").filter((name) => before.includes(name));
    this.db.exec(
      `INSERT OR IGNORE INTO workers (${kept.join(", ")}) SELECT ${kept.join(", ")} FROM workers_before; DROP TABLE workers_before;`,
    );
  }

  keptWorkers(): string {
    const hasWorkers =
      this.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'workers'",
        )
        .get() != null;
    if (!hasWorkers) return "";
    return isPlanted("drop-workers")
      ? "DROP TABLE workers;"
      : "DROP TABLE IF EXISTS workers_before; ALTER TABLE workers RENAME TO workers_before;";
  }

  migrate(version: number): void {
    const hasJobs =
      this.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'jobs'",
        )
        .get() != null;
    const steps: Array<string> = [];
    for (let from = hasJobs ? version : SCHEMA; from < SCHEMA; from += 1) {
      const step = isPlanted("schema-drop")
        ? "DROP TABLE jobs; DROP TABLE IF EXISTS chunks;"
        : MIGRATIONS[from];
      if (step == null)
        throw new Error(
          `the ledger has schema ${version}, and schema ${from} has no migration to ${from + 1} in ledger.ts; add one so its jobs are kept`,
        );
      steps.push(step);
      if (isPlanted("schema-drop")) break;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        `${steps.join("\n")}\n${this.keptWorkers()}\nPRAGMA user_version = ${SCHEMA};`,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollback();
      throw error;
    }
  }

  rollback(): void {
    if (this.db.isTransaction || isPlanted("rollback"))
      this.db.exec("ROLLBACK");
  }

  append(id: number, data: Uint8Array, isOutput: boolean): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { size } = this.db
        .prepare("SELECT size FROM jobs WHERE id = ?")
        .get(id) as { size: number };
      this.db
        .prepare("INSERT INTO chunks (job, start, data) VALUES (?, ?, ?)")
        .run(id, size, data);
      this.db
        .prepare(
          "UPDATE jobs SET size = size + ?, uploaded = uploaded + ? WHERE id = ?",
        )
        .run(data.length, isOutput ? data.length : 0, id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollback();
      throw error;
    }
  }

  read(id: number, offset: number, limit: number): Uint8Array {
    const rows = this.db
      .prepare(
        "SELECT start, data FROM chunks WHERE job = ? AND start + length(data) > ? ORDER BY start",
      )
      .all(id, offset) as Array<{ start: number; data: Uint8Array }>;
    const parts: Array<Uint8Array> = [];
    let length = 0;
    for (const { start, data } of rows) {
      if (length >= limit) break;
      const part = data.subarray(Math.max(0, offset - start));
      parts.push(part);
      length += part.length;
    }
    const result = new Uint8Array(Math.min(length, limit));
    let at = 0;
    for (const part of parts) {
      const taken = part.subarray(0, result.length - at);
      result.set(taken, at);
      at += taken.length;
      if (at >= result.length) break;
    }
    return result;
  }

  lastByte(id: number): number | null {
    const row = this.db
      .prepare(
        "SELECT data FROM chunks WHERE job = ? ORDER BY start DESC LIMIT 1",
      )
      .get(id) as { data: Uint8Array } | undefined;
    return row == null ? null : (row.data.at(-1) ?? null);
  }

  prune(before: number): void {
    this.db
      .prepare(
        "DELETE FROM chunks WHERE job IN (SELECT id FROM jobs WHERE state = 'done' AND ended < ?)",
      )
      .run(before);
    this.db
      .prepare("DELETE FROM jobs WHERE state = 'done' AND ended < ?")
      .run(before);
  }

  submit(spec: Spec, now: number): number {
    const { highest } = this.db
      .prepare("SELECT COALESCE(MAX(id), 0) AS highest FROM jobs")
      .get() as { highest: number };
    const id = Math.max(highest, this.issued()) + 1;
    this.db
      .prepare(
        "INSERT INTO jobs (id, spec, state, submitted) VALUES (?, ?, 'queued', ?)",
      )
      .run(id, JSON.stringify(spec), now);
    writeFileSync(this.idsFile, String(id));
    return id;
  }

  job(id: number): Job | null {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return row == null ? null : toJob(row as Row);
  }

  live(): Array<Job> {
    const sizes = new Map<string, number | null>();
    const durations = new Map<string, number | null>();
    const plans = new Map<string, Array<number> | null>();
    return this.db
      .prepare(
        "SELECT * FROM jobs INDEXED BY live WHERE state != 'done' ORDER BY id",
      )
      .all()
      .map((row) => {
        const job = toJob(row as Row);
        const key = `${job.class}\n${job.label}`;
        if (!sizes.has(key))
          sizes.set(key, this.measured(job.class, job.label));
        const measured = sizes.get(key) ?? job.memory;
        if (!durations.has(key))
          durations.set(key, this.longest(job.class, job.label));
        if (
          (job.class === "fast" || job.class === "gate") &&
          !plans.has(job.label)
        )
          plans.set(job.label, this.planOf(job.label));
        return {
          ...job,
          longest: durations.get(key) ?? null,
          plan: plans.get(job.label) ?? null,
          memory: Math.max(measured, Number((row as Row).peak)),
        };
      });
  }

  measured(klass: Class, label: string, worker?: string): number | null {
    if (isPlanted("declared")) return null;
    const rows = this.db
      .prepare(
        `SELECT peak, used, killed FROM jobs WHERE state = 'done' AND peak > 0 AND json_extract(spec, '$.class') = ? AND json_extract(spec, '$.label') = ?${worker == null ? "" : " AND worker = ?"} ORDER BY id DESC LIMIT 200`,
      )
      .all(
        ...(worker == null ? [klass, label] : [klass, label, worker]),
      ) as Array<{ peak: number; used: number | null; killed: number | null }>;
    const latest = isPlanted("any-workers") ? undefined : rows[0]?.used;
    const peaks: Array<number> = [];
    let kill = 0;
    for (const { peak, used, killed } of rows) {
      if (peaks.length >= 20 || (latest != null && used !== latest)) continue;
      peaks.push(peak);
      if (killed === 1) kill = Math.max(kill, peak);
    }
    if (peaks.length >= MEASURED_RUNS)
      return Math.ceil(Math.max(...peaks) * 1.1);
    return kill > 0 && !isPlanted("capped-peak-as-is")
      ? Math.ceil(kill * 1.1)
      : null;
  }

  longest(klass: Class, label: string): number | null {
    const rows = this.db
      .prepare(
        "SELECT ended - started AS took FROM jobs WHERE state = 'done' AND started IS NOT NULL AND ended IS NOT NULL AND json_extract(spec, '$.class') = ? AND json_extract(spec, '$.label') = ? ORDER BY id DESC LIMIT 20",
      )
      .all(klass, label) as Array<{ took: number }>;
    return rows.length < MEASURED_RUNS
      ? null
      : Math.max(...rows.map(({ took }) => Number(took)));
  }

  fastKeep(
    name: string,
    worker: Pick<Worker, "capacity" | "reserve" | "fits" | "gateFits">,
  ): number {
    const latest = this.db
      .prepare(
        "SELECT * FROM jobs WHERE id IN (SELECT MAX(id) FROM (SELECT id, spec FROM jobs WHERE worker = ? AND state = 'done' AND peak > 0 AND used IS NOT NULL AND json_extract(spec, '$.class') = 'fast' AND ended > ? ORDER BY id DESC LIMIT 200) GROUP BY json_extract(spec, '$.label'))",
      )
      .all(name, Date.now() - seconds(KEEP_WINDOW))
      .map((row) => toJob(row as Row));
    let keep = 0;
    for (const last of latest) {
      const measured = this.measured("fast", last.label, name) ?? 0;
      const fit = fitFor(worker, last);
      const plan = this.planOf(last.label);
      const next: Job = {
        ...last,
        state: "queued",
        granted: null,
        plan,
        memory: this.measured("fast", last.label) ?? last.memory,
      };
      const floor =
        fit == null ||
        plan == null ||
        plan.length === 0 ||
        isPlanted("kept-estimate")
          ? measured
          : isPlanted("kept-at-widest")
            ? kneeFloor(fit, plan, fit.widest, need(fit, fit.widest), 1.25)
            : (fastFloor(next, worker) ?? measured);
      keep = Math.max(keep, floor);
    }
    return keep;
  }

  recent(count: number): Array<Job> {
    return this.db
      .prepare(
        "SELECT * FROM jobs WHERE state = 'done' ORDER BY ended DESC LIMIT ?",
      )
      .all(count)
      .map((row) => toJob(row as Row));
  }

  workers(): Array<Worker> {
    return this.db
      .prepare("SELECT * FROM workers ORDER BY name")
      .all()
      .map((row) => {
        const worker = toWorker(row as Row);
        return {
          ...worker,
          ...this.reserve(worker),
          ...this.diskOf(worker),
          cores: this.coresOf(worker.name),
          fastIdle: this.isFastIdle(worker),
        };
      });
  }

  recordEnd(
    id: number,
    cpu: number,
    load: number | null,
    used: number | null,
    plan: Array<number> | null,
  ): void {
    this.db
      .prepare(
        "UPDATE jobs SET cpu = ?, load = ?, used = ?, plan = ? WHERE id = ?",
      )
      .run(
        Math.round(cpu),
        load,
        used,
        plan == null ? null : JSON.stringify(plan),
        id,
      );
  }

  planOf(label: string, klass?: Class): Array<number> | null {
    const row = this.db
      .prepare(
        `SELECT plan FROM jobs WHERE state = 'done' AND plan IS NOT NULL AND json_extract(spec, '$.label') = ?${klass == null ? "" : " AND json_extract(spec, '$.class') = ?"} ORDER BY id DESC LIMIT 1`,
      )
      .get(...(klass == null ? [label] : [label, klass])) as
      | { plan: string }
      | undefined;
    return row == null ? null : (JSON.parse(row.plan) as Array<number>);
  }

  recordDisk(id: number, disk: number): void {
    this.db
      .prepare("UPDATE jobs SET disk = ? WHERE id = ?")
      .run(Math.round(disk), id);
  }

  isFastIdle(worker: Worker): boolean {
    if (isPlanted("fast-floor-always")) return false;
    const since = Date.now() - seconds(FAST_IDLE);
    const recent = this.db
      .prepare(
        "SELECT json_extract(spec, '$.class') AS class, ended FROM jobs WHERE worker = ? ORDER BY id DESC LIMIT 100",
      )
      .all(worker.name) as Array<{ class: string; ended: number | null }>;
    if (
      recent.some(
        (row) =>
          row.class === "fast" && (row.ended == null || row.ended > since),
      )
    )
      return false;
    return this.db
      .prepare(
        "SELECT * FROM jobs INDEXED BY live WHERE state != 'done' AND state = 'queued' AND json_extract(spec, '$.class') = 'fast'",
      )
      .all()
      .every((row) => !canRun(toJob(row as Row), worker));
  }

  coresOf(name: string): Record<string, number> {
    const rows = this.db
      .prepare(
        "SELECT json_extract(spec, '$.label') AS label, cpu, started, ended FROM jobs WHERE worker = ? AND state = 'done' AND started IS NOT NULL AND ended > started ORDER BY id DESC LIMIT 500",
      )
      .all(name) as Array<{
      label: string;
      cpu: number;
      started: number;
      ended: number;
    }>;
    const samples = new Map<string, Array<number>>();
    for (const { label, cpu, started, ended } of rows) {
      const list = samples.get(label) ?? [];
      if (list.length < CPU_RUNS)
        list.push(cpu / Math.max(1, (ended - started) / 1000));
      samples.set(label, list);
    }
    const cores: Record<string, number> = {};
    for (const [label, list] of samples) {
      if (list.length < MEASURED_RUNS) continue;
      const sorted = list.toSorted((left, right) => left - right);
      cores[label] =
        sorted[Math.ceil(sorted.length * 0.9) - 1] ?? DEFAULT_CORES;
    }
    return cores;
  }

  diskOf({
    name,
    slots,
    disk,
  }: Pick<Worker, "name" | "slots" | "disk">): Pick<
    Worker,
    "footprints" | "diskFloor" | "diskSource"
  > {
    const rows = this.db
      .prepare(
        "SELECT json_extract(spec, '$.label') AS label, disk FROM jobs WHERE worker = ? AND state = 'done' AND disk IS NOT NULL ORDER BY id DESC LIMIT 2000",
      )
      .all(name) as Array<{ label: string; disk: number }>;
    const { footprints, largest } = footprintsOf(rows);
    const each = Math.max(DISK_FOOTPRINT, largest.size);
    const measured =
      largest.count === 0
        ? "no label has 5 measured jobs yet"
        : `the largest measured is ${largest.label} at ${largest.size} MB from ${largest.count} jobs`;
    if (isPlanted("slots-disk-floor"))
      return {
        footprints,
        diskFloor: DISK_MARGIN + slots * each,
        diskSource: `${DISK_MARGIN} MB margin + ${slots} slots × ${each} MB, the larger of ${DISK_FOOTPRINT} MB and the most a checkout grew in one job (${measured})`,
      };
    const floor = DISK_MARGIN + each;
    const share = disk == null ? floor : Math.round(disk.total * DISK_SHARE);
    return {
      footprints,
      diskFloor: Math.min(floor, share),
      diskSource: `${DISK_MARGIN} MB margin + the job's own checkout growth, at most ${each} MB, the larger of ${DISK_FOOTPRINT} MB and the most a checkout grew in one job (${measured})${floor > share ? `; problem: clamped to ${share} MB, a quarter of the disk, since no job's growth can ask more` : ""}`,
    };
  }

  reclaimed(
    worker: string,
    entries: Array<{ checkout: string; size: number; at: number }>,
  ): void {
    for (const { checkout, size, at } of entries)
      this.db
        .prepare(
          "INSERT OR IGNORE INTO reclaims (worker, checkout, size, at) VALUES (?, ?, ?, ?)",
        )
        .run(worker, checkout, Math.round(size), at);
  }

  reclaims(
    since: number,
  ): Array<{ worker: string; count: number; size: number }> {
    return this.db
      .prepare(
        "SELECT worker, COUNT(*) AS count, SUM(size) AS size FROM reclaims WHERE at >= ? GROUP BY worker ORDER BY worker",
      )
      .all(since)
      .map((row) => ({
        worker: String((row as Row).worker),
        count: Number((row as Row).count),
        size: Number((row as Row).size),
      }));
  }

  loads(worker: string, since: number): Array<number> {
    return this.db
      .prepare(
        "SELECT load FROM jobs WHERE worker = ? AND ended >= ? AND load IS NOT NULL ORDER BY load",
      )
      .all(worker, since)
      .map((row) => Number((row as Row).load));
  }

  recordRegrant(id: number, memory: number, workers: number): void {
    this.db
      .prepare("UPDATE jobs SET granted = ?, given = ? WHERE id = ?")
      .run(memory, workers, id);
  }

  recordLimit(id: number, limit: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET spec = json_set(spec, '$.limit', ?) WHERE id = ? AND json_extract(spec, '$.limit') IS NOT ?",
      )
      .run(limit, id, limit);
  }

  recordCancel(id: number, by: string, reason: string): void {
    this.db
      .prepare(
        "UPDATE jobs SET spec = json_set(spec, '$.canceled', json(?)) WHERE id = ?",
      )
      .run(JSON.stringify({ by, reason }), id);
  }

  recordKill(id: number): void {
    this.db.prepare("UPDATE jobs SET killed = 1 WHERE id = ?").run(id);
  }

  recordPeak(id: number, peak: number, live: number | null = null): void {
    this.db
      .prepare(
        "UPDATE jobs SET peak = MAX(peak, ?), live = COALESCE(?, live) WHERE id = ?",
      )
      .run(Math.round(peak), live == null ? null : Math.round(live), id);
  }

  samples(name: string): {
    requests: Map<string, number>;
    peaks: Map<string, Array<number>>;
    points: Map<string, Array<Point>>;
    recent: Map<string, Array<Point>>;
    gatePoints: Map<string, Array<Point>>;
    gateRecent: Map<string, Array<Point>>;
    kills: Map<string, Point>;
    asked: Map<string, number>;
  } {
    const rows = this.db
      .prepare(
        `SELECT id, json_extract(spec, '$.class') AS class, json_extract(spec, '$.label') AS label, json_extract(spec, '$.memory') AS memory, json_extract(spec, '$.workers') AS asked, json_array_length(plan) AS files, state, peak, killed, ended, ${isPlanted("fit-given") ? "given" : "COALESCE(used, given)"} AS given FROM jobs WHERE worker = ? AND json_extract(spec, '$.class') IN ('gate', 'fast') AND json_extract(spec, '$.label') NOT LIKE 'rerun%' ORDER BY id DESC LIMIT 2000`,
      )
      .all(name) as Array<{
      id: number;
      class: Class;
      label: string;
      memory: number;
      asked: number | null;
      files: number | null;
      state: State;
      peak: number;
      killed: number | null;
      ended: number | null;
      given: number | null;
    }>;
    const isPooled = isPlanted("any-request");
    const requests = new Map<string, number>();
    const peaks = new Map<string, Array<number>>();
    for (const { class: klass, label, memory, state, peak } of rows) {
      if (klass !== "gate") continue;
      const part = partOf(label);
      if (!requests.has(part)) requests.set(part, memory);
      const list = peaks.get(part) ?? [];
      if (
        state === "done" &&
        peak > 0 &&
        list.length < 20 &&
        (isPooled || memory === requests.get(part))
      )
        list.push(peak);
      peaks.set(part, list);
    }
    return { requests, peaks, ...pointsOf(rows) };
  }

  reserve({
    name,
    capacity,
    parts,
    optional,
    floor,
    devices,
  }: Pick<
    Worker,
    "name" | "capacity" | "parts" | "optional" | "floor" | "devices"
  >): Pick<
    Worker,
    | "estimates"
    | "floors"
    | "fits"
    | "gateFits"
    | "gateSlots"
    | "reserve"
    | "reserveSource"
    | "fastKeep"
  > {
    if (isPlanted("no-gate-reserve"))
      return {
        estimates: {},
        floors: {},
        fits: {},
        gateFits: {},
        fastKeep: 0,
        gateSlots: 0,
        reserve: 0,
        reserveSource: "planted off",
      };
    const {
      requests,
      peaks,
      points,
      recent,
      gatePoints,
      gateRecent,
      kills,
      asked,
    } = this.samples(name);
    const estimates: Record<string, number> = {};
    const floors: Record<string, number> = {};
    const fits: Record<string, Fit> = {};
    const gateFits: Record<string, Fit> = {};
    const sources: Array<string> = [];
    const seeds = Object.assign({}, ...parts) as Record<string, number>;
    const { groups, choices } = selected(parts, this.split());
    groups.push(...measuredGroups(peaks, seeds));
    const labels = new Set([
      ...parts.flatMap((group) => Object.keys(group)),
      ...groups.flat(),
    ]);
    for (const label of labels) {
      const fit = fitOf(
        points.get(label) ?? [],
        recent.get(label) ?? [],
        kills.get(label) ?? null,
      );
      if (fit != null) fits[label] = fit;
      const gated = gatePoints.get(label) ?? [];
      const gateFit =
        gated.length < GATE_SAMPLES || isPlanted("pooled-gate-tail")
          ? null
          : fitOf(gated, gateRecent.get(label) ?? [], kills.get(label) ?? null);
      if (gateFit != null) gateFits[label] = gateFit;
      const sized = fitFor({ fits, gateFits }, { class: "gate", label });
      const found =
        sized == null
          ? estimateOf(label, peaks.get(label) ?? [], {
              seed: seeds[label],
              request: requests.get(label),
              capacity,
            })
          : fittedOf(label, sized, {
              capacity,
              asked: asked.get(label),
              critical: criticalOf(this.planOf(label, "gate")),
              isGate: gateFit != null,
            });
      if (found == null) continue;
      estimates[label] = found.estimate;
      if (found.peak != null) floors[label] = found.peak;
      sources.push(found.source);
    }
    if (choices.length > 0) sources.push(`reserving ${choices.join("; ")}`);
    const reserved = reservedOf(groups, optional, sources);
    const sized = floored(estimates, { groups, reserved }, sources, capacity, {
      floor,
      device: largestDevice(devices),
    });
    return {
      ...sized,
      floors,
      fits,
      gateFits,
      fastKeep: this.fastKeep(name, {
        capacity,
        reserve: sized.reserve,
        fits,
        gateFits,
      }),
    };
  }

  split(): { isSplit: boolean; why: string } {
    if (this.splitFlag == null || !existsSync(this.splitFlag))
      return { isSplit: false, why: "since muktedir is switched off" };
    const now = Date.now();
    const linux = this.db
      .prepare("SELECT * FROM workers")
      .all()
      .map((row) => toWorker(row as Row))
      .find((worker) => worker.dims.os === "linux" && isOnline(worker, now));
    return linux == null
      ? {
          isSplit: false,
          why: "since muktedir is switched on but no Linux worker is online",
        }
      : {
          isSplit: true,
          why: `since muktedir is switched on and ${linux.name} is online`,
        };
  }

  saveWorker(worker: Worker): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO workers (name, host, remote, cpus, dims, toolchain, devices, quarantined, slots, capacity, parts, optional, floor, level, seen, free, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        worker.name,
        worker.host,
        worker.remote,
        worker.cpus,
        JSON.stringify(worker.dims),
        JSON.stringify(worker.toolchain),
        JSON.stringify(worker.devices),
        JSON.stringify(worker.quarantined),
        worker.slots,
        worker.capacity,
        JSON.stringify(worker.parts),
        JSON.stringify(worker.optional),
        worker.floor,
        worker.level,
        worker.seen,
        worker.disk?.free ?? null,
        worker.disk?.total ?? null,
      );
  }

  assign(
    id: number,
    worker: string,
    now: number,
    granted: number,
    given: number | null,
    checkout: string | null = null,
  ): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'running', worker = ?, attempt = attempt + 1, started = ?, uploaded = 0, granted = ?, given = ?, spec = CASE WHEN ? IS NULL THEN spec ELSE json_set(spec, '$.checkout', ?) END WHERE id = ?",
      )
      .run(worker, now, granted, given, checkout, checkout, id);
  }

  preempt(id: number, gate: number, lost: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'queued', worker = NULL, started = NULL, granted = NULL, given = NULL, preempted = ?, lost = COALESCE(lost, 0) + ?, queued = ? WHERE id = ?",
      )
      .run(gate, lost, Date.now(), id);
  }

  preemptions(since: number): Preemptions {
    const rows = this.db
      .prepare(
        "SELECT json_extract(job.spec, '$.class') AS class, json_extract(gate.spec, '$.label') AS label, COUNT(*) AS count, COALESCE(SUM(job.lost), 0) AS lost FROM jobs AS job LEFT JOIN jobs AS gate ON gate.id = job.preempted WHERE job.preempted IS NOT NULL AND job.submitted >= ? GROUP BY 1, 2 ORDER BY 4 DESC",
      )
      .all(since) as Array<{
      class: Class;
      label: string | null;
      count: number;
      lost: number;
    }>;
    let count = 0;
    let lost = 0;
    const kinds: Preemptions["kinds"] = [];
    for (const row of rows) {
      count += row.count;
      lost += row.lost;
      kinds.push({
        class: row.class,
        part: partOf(row.label ?? "gate"),
        count: row.count,
        lost: row.lost,
      });
    }
    const jobs = (
      this.db
        .prepare(
          "SELECT id, json_extract(spec, '$.label') AS label, preempted AS gate, lost FROM jobs WHERE preempted IS NOT NULL AND submitted >= ? ORDER BY lost DESC",
        )
        .all(since) as Array<{
        id: number;
        label: string;
        gate: number;
        lost: number | null;
      }>
    ).map((row) => ({ ...row, lost: row.lost ?? 0 }));
    return { count, lost, kinds, jobs };
  }

  restartBound(id: number, now: number): void {
    this.db.prepare("UPDATE jobs SET queued = ? WHERE id = ?").run(now, id);
  }

  requeue(id: number, fence: Fence | null = null): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'queued', worker = NULL, started = NULL, granted = NULL, given = NULL, queued = ?, fence = ? WHERE id = ?",
      )
      .run(Date.now(), fence == null ? null : JSON.stringify(fence), id);
  }

  unfence(id: number): void {
    this.db.prepare("UPDATE jobs SET fence = NULL WHERE id = ?").run(id);
  }

  stopping(id: number): void {
    this.db.prepare("UPDATE jobs SET state = 'stopping' WHERE id = ?").run(id);
  }

  queueHead(head: string, driver: string, now: number): number {
    const queued = this.db
      .prepare("SELECT id FROM heads WHERE head = ? AND state = 'queued'")
      .get(head) as { id: number } | undefined;
    if (queued != null && !isPlanted("duplicate-heads")) return queued.id;
    const { lastInsertRowid } = this.db
      .prepare(
        "INSERT INTO heads (head, driver, state, submitted) VALUES (?, ?, 'queued', ?)",
      )
      .run(head, driver, now);
    return Number(lastInsertRowid);
  }

  head(id: number): Head | null {
    const row = this.db.prepare("SELECT * FROM heads WHERE id = ?").get(id);
    return (row as Head | undefined) ?? null;
  }

  heads(): Array<Head> {
    return this.db
      .prepare("SELECT * FROM heads WHERE state != 'done' ORDER BY id")
      .all() as Array<Head>;
  }

  takeBatch(now: number, limit: number): number | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const queued = this.db
        .prepare("SELECT * FROM heads WHERE state = 'queued' ORDER BY id")
        .all() as Array<Head>;
      const taken = isPlanted("batch-per-head") ? queued.slice(0, 1) : queued;
      const first = taken[0];
      if (first == null) {
        this.db.exec("COMMIT");
        return null;
      }
      const heads = [...new Set(taken.map(({ head }) => head))];
      const id = this.submit(
        {
          label: BATCH,
          class: "gate",
          dims: { role: "gate" },
          devices: [],
          checkout: null,
          commit: null,
          tree: null,
          staged: null,
          toolchain: {},
          limit,
          memory: 300,
          workers: null,
          command: [first.driver, ...heads],
          env: {},
          nice: 0,
          wait: limit,
          origin: null,
          fitted: false,
          skipped: [],
        },
        now,
      );
      const mark = this.db.prepare(
        "UPDATE heads SET state = 'batched', batch = ? WHERE id = ?",
      );
      for (const { id: head } of taken) mark.run(id, head);
      this.db.exec("COMMIT");
      return id;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settleBatch(
    batch: number,
    results: Map<string, { exit: number; text: string }>,
  ): void {
    const batched = this.db
      .prepare("SELECT * FROM heads WHERE batch = ? AND state = 'batched'")
      .all(batch) as Array<Head>;
    for (const { id, head } of batched) {
      const result = results.get(head);
      if (result != null)
        this.db
          .prepare(
            "UPDATE heads SET state = 'done', result = ?, exit = ? WHERE id = ?",
          )
          .run(result.text, result.exit, id);
      else if (!isPlanted("no-requeue"))
        this.db
          .prepare(
            "UPDATE heads SET state = 'queued', batch = NULL WHERE id = ?",
          )
          .run(id);
    }
  }

  withdrawHead(head: string, text: string): void {
    this.db
      .prepare(
        "UPDATE heads SET state = 'done', batch = NULL, result = ?, exit = ? WHERE head = ? AND state != 'done'",
      )
      .run(text, CANCELED, head);
  }

  rebatch(batch: number): Array<string> {
    const heads = this.db
      .prepare("SELECT * FROM heads WHERE batch = ? AND state = 'batched'")
      .all(batch) as Array<Head>;
    const job = this.job(batch);
    const driver = job?.command[0];
    if (driver != null && heads.length > 0)
      this.db
        .prepare(
          "UPDATE jobs SET spec = json_set(spec, '$.command', json(?)) WHERE id = ?",
        )
        .run(
          JSON.stringify([driver, ...new Set(heads.map(({ head }) => head))]),
          batch,
        );
    return heads.map(({ head }) => head);
  }

  dropHead(id: number, text: string): void {
    if (isPlanted("drop-queue")) {
      this.db
        .prepare(
          "UPDATE heads SET state = 'done', result = ?, exit = 75 WHERE state = 'queued'",
        )
        .run(text);
      return;
    }
    this.db
      .prepare(
        "UPDATE heads SET state = 'done', result = ?, exit = 75 WHERE id = ? AND state = 'queued'",
      )
      .run(text, id);
  }

  finish(id: number, exit: number, now: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'done', exit = ?, ended = ? WHERE id = ?",
      )
      .run(exit, now, id);
  }
}

const PRIORITY: Array<Class> = isPlanted("device-before-background")
  ? [...CLASSES]
  : ["gate", "fast", "background", "device"];

type Tier = { running: number; ahead: number };

export function rank(
  job: Job,
  now: number,
  tiers?: Map<number, Tier>,
): [number, number, number] {
  const { running, ahead } = tiers?.get(job.id) ?? { running: 0, ahead: 0 };
  if (isPlanted("priority")) return [0, 0, job.submitted];
  const index = PRIORITY.indexOf(job.class);
  const isAged = now - job.submitted > AGING && !isPlanted("no-aging");
  if (!isAged) return [index, running + ahead, job.submitted];
  if (isPlanted("aged-above-gate")) return [0, ahead, job.submitted];
  const fast = PRIORITY.indexOf("fast");
  if (isPlanted("aged-to-fast"))
    return [Math.min(index, fast), ahead, job.submitted];
  return [
    index <= fast ? index : fast + 0.25 * (index - fast + 1),
    ahead,
    job.submitted,
  ];
}

export function ownerOf(job: Job): string {
  return job.origin?.agent ?? job.checkout ?? `job ${job.id}`;
}

export function tiersOf(
  queued: Array<Job>,
  running: Array<Job>,
): Map<number, Tier> {
  const tiers = new Map<number, Tier>();
  if (isPlanted("no-fair-share")) return tiers;
  const key = (job: Job): string => `${job.class} ${ownerOf(job)}`;
  const runs = new Map<string, number>();
  for (const job of running)
    if (job.class !== "gate") runs.set(key(job), (runs.get(key(job)) ?? 0) + 1);
  const queues = new Map<string, number>();
  const order = queued.toSorted(
    (left, right) => left.submitted - right.submitted || left.id - right.id,
  );
  for (const job of order) {
    if (job.class === "gate") continue;
    const ahead = queues.get(key(job)) ?? 0;
    tiers.set(job.id, { running: runs.get(key(job)) ?? 0, ahead });
    queues.set(key(job), ahead + 1);
  }
  return tiers;
}

export function byRank(
  now: number,
  tiers?: Map<number, Tier>,
): (left: Job, right: Job) => number {
  return (left, right) => {
    const [a, b] = [rank(left, now, tiers), rank(right, now, tiers)];
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || left.id - right.id;
  };
}

export function isOnline(worker: Worker, now: number): boolean {
  return now - worker.seen <= WORKER_TTL;
}

export const PREEMPT_BOUND = seconds(30);

export function attemptKey({
  id,
  attempt,
}: Pick<Reported, "id" | "attempt">): string {
  return `${id}-${attempt}`;
}

function heldAttempt(
  job: Job,
  worker: Worker,
  { attempt, memory, checkout, why }: Reported,
  released: number | null,
): Job {
  const isLent =
    (released != null &&
      released > PREEMPT_BOUND &&
      !isPlanted("unbounded-release")) ||
    isPlanted("held-without-memory");
  return {
    ...job,
    worker: worker.name,
    attempt,
    state: "stopping",
    started: null,
    isHeld: true,
    ...(why != null && { held: why }),
    checkout: checkout ?? job.checkout,
    isReleasing: released != null,
    devices:
      isPlanted("held-without-devices") || (isLent && isPlanted("lent-device"))
        ? []
        : job.devices,
    granted: isLent ? 0 : (memory ?? job.memory),
    live: isPlanted("stale-live") ? job.live : null,
    isLent,
  };
}

export function heldAttempts(
  workers: Array<Worker>,
  reports: ReadonlyMap<string, Array<Reported>>,
  preemptedAt: ReadonlyMap<string, number>,
  jobOf: (id: number) => Job | null,
  now: number,
): Array<Job> {
  const held: Array<Job> = [];
  if (isPlanted("unheld-attempt")) return held;
  for (const worker of workers) {
    if (!isOnline(worker, now) && !isPlanted("held-while-lost")) continue;
    const onHost = new Map(
      reports
        .get(worker.name)
        ?.map((reported) => [attemptKey(reported), reported]),
    );
    for (const [key, reported] of onHost) {
      const job = jobOf(reported.id);
      const isCurrent =
        job?.worker === worker.name &&
        job.attempt === reported.attempt &&
        (job.state === "running" || job.state === "stopping");
      if (job == null || isCurrent) continue;
      const at = preemptedAt.get(key);
      held.push(
        heldAttempt(job, worker, reported, at == null ? null : now - at),
      );
    }
  }
  return held;
}

function platformOf(worker: Worker, device: string): string | undefined {
  return EXCLUSIVE[device] ?? worker.devices[device]?.platform;
}

export function isOffered(
  worker: Pick<Worker, "devices">,
  device: string,
): boolean {
  const exclusive = EXCLUSIVE[device];
  if (exclusive == null) return worker.devices[device] != null;
  return Object.values(worker.devices).some(
    ({ platform }) => platform === exclusive,
  );
}

export function hasDims(
  job: Pick<Spec, "staged" | "dims" | "devices">,
  worker: Worker,
): boolean {
  if (job.staged != null && !job.staged.includes(worker.host)) return false;
  if (
    worker.dims.role != null &&
    job.dims.role !== worker.dims.role &&
    !isPlanted("shared-role")
  )
    return false;
  for (const [key, value] of Object.entries(job.dims))
    if (worker.dims[key] !== value) return false;
  return job.devices.every((device) => isOffered(worker, device));
}

function conflictOf(
  worker: Worker,
  running: Array<Job>,
  device: string,
): { job: Job; leased: string } | null {
  const platform = platformOf(worker, device);
  const isExclusive = EXCLUSIVE[device] != null;
  for (const job of running)
    for (const leased of job.devices)
      if (
        leased !== device &&
        platformOf(worker, leased) === platform &&
        (isExclusive || EXCLUSIVE[leased] != null)
      )
        return { job, leased };
  return null;
}

function deviceBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  if (isPlanted("device-lease")) return null;
  const name = worker.host;
  for (const device of job.devices) {
    const held = worker.quarantined[device];
    if (held != null)
      return `${name}: device ${device} is held back until its cleanup check passes: ${held}`;
    const platform = platformOf(worker, device);
    const isExclusive = EXCLUSIVE[device] != null;
    const sharing = running.filter((other) => other.devices.includes(device));
    const count = isExclusive ? 1 : (worker.devices[device]?.count ?? 0);
    if (sharing.length >= count)
      return `${name}: device ${device} is leased by ${sharing.map((other) => describe(other, now)).join(", ")}`;
    const conflict = conflictOf(worker, running, device);
    if (conflict != null)
      return `${name}: ${isExclusive ? device : conflict.leased} needs every ${platform} device on the host to itself, and ${describe(conflict.job, now)} holds ${conflict.leased}`;
  }
  return null;
}

export function toolchainMismatch(job: Job, worker: Worker): string | null {
  if (isPlanted("toolchain")) return null;
  const differing = Object.entries(job.toolchain).filter(
    ([key, value]) => worker.toolchain[key] !== value,
  );
  const pins = isPlanted("toolchain-pins") ? {} : (job.pins ?? {});
  for (const [key, value] of Object.entries(pins)) {
    const reported = worker.toolchain[key];
    if (reported != null && !reported.split(/\s+/).includes(value))
      differing.push([key, value]);
  }
  if (differing.length === 0) return null;
  const wanted = differing.map(([key, value]) => `${key} ${value}`).join(", ");
  const found = differing
    .map(([key]) => `${key} ${worker.toolchain[key] ?? "missing"}`)
    .join(", ");
  return `${worker.host} has ${found}, and the job needs ${wanted}`;
}

export function canRun(job: Job, worker: Worker): boolean {
  return hasDims(job, worker) && toolchainMismatch(job, worker) == null;
}

export function minutes(since: number, now: number): string {
  const total = Math.round((now - since) / 1000 / scale);
  return total < 120 ? `${total} s` : `${Math.round(total / 60)} min`;
}

export function describe(job: Job, now: number): string {
  if (job.held != null && !isPlanted("unnamed-hold"))
    return `job ${job.id} (${job.class} ${job.label}, held: ${job.held})`;
  return `job ${job.id} (${job.class} ${job.label}, ${job.state} ${minutes(job.started ?? job.submitted, now)})`;
}

function checkoutHolder(job: Job, running: Array<Job>): Job | undefined {
  if (job.checkout == null || !isPlanted("one-checkout")) return undefined;
  return running.find((other) => other.checkout === job.checkout);
}

export function checkoutFor(job: Job, running: Array<Job>): string | null {
  if (job.checkout == null) return null;
  const held = new Set(running.map((other) => other.checkout));
  if (!held.has(job.checkout)) return job.checkout;
  const base = job.checkout.replace(/\.\d+$/, "");
  let sibling = 2;
  while (held.has(`${base}.${sibling}`)) sibling++;
  return `${base}.${sibling}`;
}

function measuredGroups(
  peaks: Map<string, Array<number>>,
  seeds: Record<string, number>,
): Array<Array<string>> {
  if (!isPlanted("measured-groups")) return [];
  const groups: Array<Array<string>> = [];
  for (const [label, measured] of peaks)
    if (seeds[label] == null && measured.length >= MEASURED_RUNS)
      groups.push([label]);
  return groups;
}

function pointsOf(
  rows: Array<{
    id: number;
    class: Class;
    label: string;
    asked: number | null;
    files: number | null;
    state: State;
    peak: number;
    killed: number | null;
    ended: number | null;
    given: number | null;
  }>,
): {
  points: Map<string, Array<Point>>;
  recent: Map<string, Array<Point>>;
  gatePoints: Map<string, Array<Point>>;
  gateRecent: Map<string, Array<Point>>;
  kills: Map<string, Point>;
  asked: Map<string, number>;
} {
  const since = Date.now() - TAIL_DAYS * 86_400_000;
  const points = new Map<string, Array<Point>>();
  const recent = new Map<string, Array<Point>>();
  const gatePoints = new Map<string, Array<Point>>();
  const gateRecent = new Map<string, Array<Point>>();
  const kills = new Map<string, Point>();
  const asked = new Map<string, number>();
  for (const {
    id,
    class: klass,
    label,
    asked: wanted,
    files,
    state,
    peak,
    killed,
    ended,
    given,
  } of rows) {
    const part = partOf(label);
    if (klass === "gate" && wanted != null && !asked.has(part))
      asked.set(part, wanted);
    const fitted = points.get(part) ?? [];
    points.set(part, fitted);
    if (given == null || state !== "done" || peak <= 0) continue;
    const point = { id, workers: given, peak, files };
    const isRecent = (ended ?? 0) >= since;
    if (isRecent) appended(recent, part, point);
    if (klass === "gate")
      sampled(gatePoints, gateRecent, part, point, isRecent);
    if (fitted.length >= 20) continue;
    fitted.push(point);
    if (killed === 1) heaviest(kills, part, point);
  }
  return { points, recent, gatePoints, gateRecent, kills, asked };
}

function appended(
  points: Map<string, Array<Point>>,
  part: string,
  point: Point,
): void {
  points.set(part, [...(points.get(part) ?? []), point]);
}

function sampled(
  points: Map<string, Array<Point>>,
  recent: Map<string, Array<Point>>,
  part: string,
  point: Point,
  isRecent: boolean,
): void {
  if (isRecent) appended(recent, part, point);
  if ((points.get(part)?.length ?? 0) < 20) appended(points, part, point);
}

function heaviest(kills: Map<string, Point>, part: string, point: Point): void {
  const kill = kills.get(part);
  if (kill == null || point.peak > kill.peak) kills.set(part, point);
}

function fitOf(
  points: Array<Point>,
  recent: Array<Point>,
  killed: Point | null,
): Fit | null {
  const widths = new Set(points.map(({ workers }) => workers));
  if (points.length < MEASURED_RUNS || isPlanted("pooled-max")) return null;
  if (widths.size < 2 && isPlanted("fit-extrapolates")) return null;
  const { base, cost } = widths.size < 2 ? steepest(points) : lineOf(points);
  let tail = 0;
  let tailJob: number | null = null;
  const sampled = isPlanted("pooled-20") ? points : [...points, ...recent];
  for (const { id, workers, peak } of sampled) {
    const above = peak - (base + cost * workers);
    if (above <= tail) continue;
    tail = above;
    tailJob = id;
  }
  const bands = bandsOf(sampled, base, cost);
  return {
    base,
    cost,
    tail,
    tailJob,
    ...(bands != null && { bands }),
    widest: Math.max(...widths),
    count: points.length,
    widths: widths.size,
    killed,
  };
}

const COLD_SHARE = 0.75;

function bandsOf(
  points: Array<Point>,
  base: number,
  cost: number,
): Fit["bands"] {
  let most = 0;
  for (const { files } of points) most = Math.max(most, files ?? 0);
  if (most === 0) return undefined;
  const coldFiles = Math.ceil(COLD_SHARE * most);
  let warmTail = 0;
  for (const { workers, peak, files } of points)
    if (files != null && files < coldFiles)
      warmTail = Math.max(warmTail, peak - (base + cost * workers));
  return { coldFiles, warmTail };
}

function isColdPlan(fit: Fit, files: number): boolean {
  return fit.bands != null && files >= fit.bands.coldFiles;
}

function tailFor(fit: Fit, files: number): number {
  if (isPlanted("regrant-without-tail")) return 0;
  return fit.bands == null || isColdPlan(fit, files)
    ? fit.tail
    : fit.bands.warmTail;
}

function admissionTail(fit: Fit): number {
  return fit.bands == null || isPlanted("admit-cold-floor")
    ? fit.tail
    : fit.bands.warmTail;
}

function steepest(points: Array<Point>): { base: number; cost: number } {
  let cost = 0;
  for (const { workers, peak } of points) cost = Math.max(cost, peak / workers);
  return { base: 0, cost };
}

function lineOf(points: Array<Point>): { base: number; cost: number } {
  let workerSum = 0;
  let peakSum = 0;
  for (const { workers, peak } of points) {
    workerSum += workers;
    peakSum += peak;
  }
  const workerMean = workerSum / points.length;
  const peakMean = peakSum / points.length;
  let spread = 0;
  let covariance = 0;
  for (const { workers, peak } of points) {
    spread += (workers - workerMean) ** 2;
    covariance += (workers - workerMean) * (peak - peakMean);
  }
  const cost = Math.max(0, covariance / spread);
  return { base: peakMean - cost * workerMean, cost };
}

function margined(fit: Fit): { base: number; cost: number } {
  return { base: (11 * fit.base) / 10, cost: (11 * fit.cost) / 10 };
}

function need(fit: Fit, workers: number, tail = fit.tail): number {
  const { base, cost } = margined(fit);
  const above = isPlanted("fit-mean") ? 0 : tail;
  const linear = Math.max(
    Math.ceil(base + workers * cost),
    Math.ceil(fit.base + workers * fit.cost + above),
  );
  const { killed } = fit;
  if (killed == null || workers < killed.workers || isPlanted("kill-ignored"))
    return linear;
  return Math.max(linear, Math.ceil(killed.peak * 1.1) + 1);
}

function widestOf(fit: Fit, workers: number, files?: number, step = 0): number {
  const runnable =
    files == null || files === 0 || isPlanted("workers-past-files")
      ? workers
      : Math.min(workers, files);
  if (isPlanted("fit-extrapolates")) return runnable;
  const sampled = fit.widths < 2 ? Math.max(1, fit.widest - 1) : fit.widest;
  return Math.min(runnable, sampled + (isPlanted("cap-at-widest") ? 0 : step));
}

export function fitOfPart(worker: Worker, job: Job): string {
  const fit = fitFor(worker, job);
  if (fit == null || isPlanted("no-fit-env")) return "seed";
  const { base, cost } = margined(fit);
  return `base=${Math.max(0, Math.ceil(base))} worker=${Math.ceil(cost)}`;
}

export function wantOf(job: Job, worker: Worker): number {
  const fit = fitFor(worker, job);
  const want =
    fit == null || job.workers == null
      ? Math.max(job.declared, job.memory)
      : need(fit, widestOf(fit, job.workers, job.plan?.length));
  return withinCapacity(want, worker);
}

function withinCapacity(memory: number, worker: Worker): number {
  return isPlanted("gate-over-capacity")
    ? memory
    : Math.min(memory, worker.capacity);
}

export function workersFor(
  job: Job,
  worker: Worker,
  grant: number,
): number | null {
  if (job.workers == null) return null;
  const fit = fitFor(worker, job);
  if (fit == null)
    return Math.max(
      1,
      Math.min(
        job.workers,
        Math.floor((job.workers * grant) / Math.max(1, wantOf(job, worker))),
      ),
    );
  return fittedWorkers(fit, job.workers, job.plan, grant);
}

function fittedWorkers(
  fit: Fit,
  most: number,
  plan: Array<number> | null | undefined,
  grant: number,
): number {
  for (let workers = widestOf(fit, most, plan?.length); workers > 1; workers--)
    if (need(fit, workers) <= grant) return workers;
  return 1;
}

function criticalOf(plan: Array<number> | null): number | null {
  if (plan == null || plan.length === 0 || isPlanted("reserve-at-widest"))
    return null;
  let sum = 0;
  for (const ms of plan) sum += ms;
  const longest = Math.max(...plan);
  return longest > 0 ? Math.max(1, Math.ceil(sum / longest)) : null;
}

function fittedOf(
  label: string,
  fit: Fit,
  {
    capacity,
    asked,
    critical,
    isGate,
  }: {
    capacity: number;
    asked: number | undefined;
    critical: number | null;
    isGate: boolean;
  },
): { estimate: number; peak: number; source: string } {
  const wanted = Math.min(asked ?? fit.widest, critical ?? fit.widest);
  const planned = isPlanted("estimate-at-widest")
    ? fit.widest
    : widestOf(fit, wanted);
  const tail = admissionTail(fit);
  const estimate = Math.min(capacity, need(fit, planned, tail));
  return {
    estimate,
    peak: Math.round(estimate / 1.1),
    source: `${label} ${estimate} MB, 1.1 × fit base ${Math.round(fit.base)} MB + W × cost ${Math.round(fit.cost)} MB${tail > 0 ? ` + ${tail === fit.tail ? `the ${Math.round(tail)} MB job ${fit.tailJob}, the highest of its last 7 days, sits above that line` : `the ${Math.round(tail)} MB the highest warm part sits above that line, with parts of ${fit.bands?.coldFiles} files or more regranted to the ${Math.round(fit.tail)} MB of job ${fit.tailJob}`}` : ""} at W = ${planned}${critical != null && critical <= (asked ?? fit.widest) ? `, the critical path of its last gate plan` : ""}, from ${fit.count} ${isGate ? "gate " : ""}samples up to W = ${fit.widest}${fit.widths < 2 ? ", all at one W, so its cost is the largest peak per worker" : ""}${fit.killed == null ? "" : `, above the ${fit.killed.peak} MB peak of a job killed at W = ${fit.killed.workers}`}`,
  };
}

function estimateOf(
  label: string,
  measured: Array<number>,
  {
    seed,
    request,
    capacity,
  }: {
    seed: number | undefined;
    request: number | undefined;
    capacity: number;
  },
): { estimate: number; peak: number | null; source: string } | null {
  const at = request == null ? "" : ` at its ${request} MB request`;
  if (measured.length >= MEASURED_RUNS && !isPlanted("unmeasured-reserve")) {
    const peak = Math.max(...measured);
    const estimate = Math.min(capacity, Math.ceil(peak * 1.1));
    return {
      estimate,
      peak,
      source: `${label} ${estimate} MB, 1.1 × ${peak} MB from ${measured.length} gates${at}`,
    };
  }
  if (seed == null) return null;
  return {
    estimate: seed,
    peak: null,
    source: `${label} ${seed} MB, seed, ${Math.min(measured.length, MEASURED_RUNS)} of ${MEASURED_RUNS} measured${at}`,
  };
}

function selected(
  parts: Array<Record<string, number>>,
  { isSplit, why }: { isSplit: boolean; why: string },
): { groups: Array<Array<string>>; choices: Array<string> } {
  const groups: Array<Array<string>> = [];
  const choices: Array<string> = [];
  for (const group of parts) {
    const labels = Object.keys(group);
    const chosen = isSplit ? labels[0] : labels.at(-1);
    if (
      chosen == null ||
      labels.length < 2 ||
      isPlanted("reserve-every-alternative")
    ) {
      groups.push(labels);
      continue;
    }
    groups.push([chosen]);
    choices.push(`${chosen} of ${labels.join("/")}, ${why}`);
  }
  return { groups, choices };
}

function reservedOf(
  groups: Array<Array<string>>,
  optional: Array<string>,
  sources: Array<string>,
): Array<Array<string>> {
  if (isPlanted("reserve-optional")) return groups;
  const reserved = groups.filter((group) =>
    group.some((label) => !optional.includes(label)),
  );
  if (reserved.length < groups.length)
    sources.push(`not reserving ${optional.join(", ")}, which a gate may skip`);
  return reserved;
}

function largest(
  estimates: Record<string, number>,
  groups: Array<Array<string>>,
): number {
  let total = 0;
  for (const group of groups)
    total += Math.max(0, ...group.map((label) => estimates[label] ?? 0));
  return total;
}

function largestDevice(devices: Record<string, Offer>): number {
  if (isPlanted("uncapped-reserve")) return 0;
  let largest = 0;
  for (const { platform } of Object.values(devices))
    largest = Math.max(largest, DEVICE_MEMORY[platform] ?? 0);
  return largest;
}

function floored(
  estimates: Record<string, number>,
  {
    groups,
    reserved,
  }: { groups: Array<Array<string>>; reserved: Array<Array<string>> },
  sources: Array<string>,
  capacity: number,
  { floor, device }: { floor: number; device: number },
): Pick<Worker, "estimates" | "gateSlots" | "reserve" | "reserveSource"> {
  const wanted = largest(estimates, reserved);
  const ceiling = Math.max(0, capacity - Math.max(floor, device));
  const gateSlots = groups.length;
  if (wanted <= ceiling || isPlanted("no-agent-floor"))
    return {
      estimates,
      gateSlots,
      reserve: Math.min(capacity, wanted),
      reserveSource:
        sources.length === 0 ? "no gate parts" : sources.join("; "),
    };
  const throttled: Record<string, number> = {};
  for (const [label, estimate] of Object.entries(estimates))
    throttled[label] = Math.floor((estimate * ceiling) / wanted);
  const reserve = largest(throttled, reserved);
  const within = reserved
    .flat()
    .map((label) => `${label} ${throttled[label] ?? 0} MB`)
    .join(", ");
  return {
    estimates: throttled,
    gateSlots,
    reserve,
    reserveSource: `${sources.join("; ")}; warning: the parts want ${wanted} MB, which would leave ${device > floor ? `less than the largest recent device job here, ${device} MB` : `agents less than their ${floor} MB floor`}, so each part runs throttled within ${within}`,
  };
}

export interface Regrant {
  memory: number;
  workers: number;
  critical: number | null;
  reserved: number;
  borrowed: number;
  victims: Array<Job>;
}

export function admitted(job: Job, worker: Worker): number {
  if (job.state !== "queued" && job.granted != null) return job.granted;
  if (job.class !== "gate") return agentAdmitted(job, worker);
  if (isPlanted("host-reserve") && worker.reserve > 0)
    return Math.min(job.memory, worker.reserve);
  return withinCapacity(shareOf(job, worker), worker);
}

function agentAdmitted(
  job: Job,
  { capacity, reserve }: Pick<Worker, "capacity" | "reserve">,
): number {
  const room = Math.max(0, capacity - reserve);
  const isKept =
    job.declared > room && (!job.fitted || isPlanted("unclamped-shrunk"));
  return isKept || isPlanted("unclamped")
    ? job.memory
    : Math.min(job.memory, room);
}

function shareOf(job: Job, worker: Worker): number {
  const part = partOf(job.label);
  let share = worker.estimates[part] ?? job.memory;
  if (isPlanted("skip-ignored")) return share;
  for (const group of worker.parts) {
    const labels = Object.keys(group);
    if (
      labels.includes(part) ||
      labels.every((label) => worker.optional.includes(label))
    )
      continue;
    const skipped = labels.filter((label) => job.skipped.includes(label));
    share += Math.max(
      0,
      ...skipped.map((label) => worker.estimates[label] ?? 0),
    );
  }
  return share;
}

export function heldBy(job: Job, worker: Worker): number {
  const grant = admitted(job, worker);
  if (job.state === "queued" || job.live == null || isPlanted("grant-only"))
    return grant;
  return Math.max(grant, job.live);
}

export function gateFloor(job: Job, worker: Worker): number {
  const share = admitted(job, worker);
  const part = partOf(job.label);
  const floor = worker.floors[part];
  const estimate = worker.estimates[part];
  if (floor == null || estimate == null || isPlanted("preempt-fast"))
    return share;
  return Math.max(0, share - Math.max(0, estimate - floor));
}

function isKeptBeside(job: Job): boolean {
  return (
    job.class === "gate" ||
    job.class === "fast" ||
    (job.isLent === true && !isPlanted("lent-beside-kept")) ||
    (job.state === "running" &&
      job.preempted != null &&
      !isPlanted("gate-waits-for-protected"))
  );
}

function besideKept(
  job: Job,
  worker: Worker,
  running: Array<Job>,
): number | null {
  if (job.class !== "gate" || running.some((other) => !isKeptBeside(other)))
    return null;
  let held = 0;
  for (const other of running) held += heldBy(other, worker);
  const left = worker.capacity - held;
  return left >= gateFloor(job, worker) ? left : null;
}

export function isProtected(job: Job, now: number): boolean {
  if (job.preempted != null && !isPlanted("repreempt")) return true;
  return (
    job.longest != null &&
    !isPlanted("preempt-late") &&
    now - (job.started ?? now) > job.longest / 2
  );
}

export type VictimChoice = {
  victims: Array<Job>;
  needed: number;
  lost: number;
  classLost: number;
};

function heldBeside(
  gate: Job,
  worker: Worker,
  running: Array<Job>,
): { room: number; agents: number } {
  const unreserved = (job: Job): number =>
    worker.optional.includes(partOf(job.label)) ? admitted(job, worker) : 0;
  let room = worker.capacity - worker.reserve - unreserved(gate);
  let agents = 0;
  for (const job of running)
    if (job.class === "gate") room -= unreserved(job);
    else agents += heldBy(job, worker);
  return { room, agents };
}

export function doesFreeEnough(
  gate: Job,
  worker: Worker,
  running: Array<Job>,
  chosen: Array<Job>,
  now: number,
): boolean {
  const { room, agents } = heldBeside(gate, worker, running);
  let held = agents;
  for (const job of chosen) held -= heldBy(job, worker);
  if (held <= room) return true;
  const gone = new Set(chosen.map(({ id }) => id));
  return (
    blocker(
      gate,
      worker,
      running.filter(({ id }) => !gone.has(id)),
      now,
    ) == null
  );
}

export function victimsFor(
  gate: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Array<Job> {
  return victimChoice(gate, worker, running, now).victims;
}

export function victimChoice(
  gate: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): VictimChoice {
  const order = ["background", "device", "fast"];
  const { room, agents } = heldBeside(gate, worker, running);
  const borrowers = running
    .filter(
      (job) =>
        job.class !== "gate" &&
        job.state === "running" &&
        !isProtected(job, now),
    )
    .toSorted(
      (left, right) =>
        order.indexOf(left.class) - order.indexOf(right.class) ||
        (right.started ?? 0) - (left.started ?? 0),
    );
  const isEnough = (chosen: Array<Job>): boolean =>
    doesFreeEnough(gate, worker, running, chosen, now);
  const inOrder: Array<Job> = [];
  for (const job of borrowers) {
    if (isEnough(inOrder)) break;
    inOrder.push(job);
  }
  const choice = (victims: Array<Job>): VictimChoice => ({
    victims,
    needed: Math.max(0, agents - room),
    lost: lostOf(victims, now),
    classLost: lostOf(inOrder, now),
  });
  if (isPlanted("class-order-victims") || !isEnough(inOrder))
    return choice(inOrder);
  return choice(cheapest(borrowers, inOrder, isEnough, now));
}

function lostOf(jobs: Array<Job>, now: number): number {
  let lost = 0;
  for (const job of jobs) lost += now - (job.started ?? now);
  return lost;
}

function cheapest(
  borrowers: Array<Job>,
  start: Array<Job>,
  isEnough: (chosen: Array<Job>) => boolean,
  now: number,
): Array<Job> {
  if (borrowers.length > 12) return start;
  let best = start;
  let bestLost = lostOf(start, now);
  for (let mask = 0; mask < 2 ** borrowers.length; mask++) {
    const chosen = borrowers.filter((_, index) => (mask & (1 << index)) !== 0);
    const lost = lostOf(chosen, now);
    if (
      lost > bestLost ||
      (lost === bestLost && chosen.length >= best.length) ||
      !isEnough(chosen)
    )
      continue;
    best = chosen;
    bestLost = lost;
  }
  return best;
}

function isPreemptable(
  other: Job,
  job: Job,
  worker: Worker,
  now: number,
): boolean {
  return (
    (worker.slots > 1 || isPlanted("reserved-stops-one-slot")) &&
    other.class === "background" &&
    !isProtected(other, now) &&
    ((other.started ?? now) <= ceilingOf(job) - seconds(job.wait) / 2 ||
      other.submitted > job.submitted)
  );
}

function reservedVictims(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Array<Job> {
  if (
    isPlanted("no-reserved-preempt") ||
    blocker(job, worker, running, now) == null
  )
    return [];
  const borrowers = running
    .filter(
      (other) =>
        other.state === "running" && isPreemptable(other, job, worker, now),
    )
    .toSorted((left, right) => (right.started ?? 0) - (left.started ?? 0));
  const isEnough = (chosen: Array<Job>): boolean => {
    const gone = new Set(chosen.map(({ id }) => id));
    return (
      blocker(
        job,
        worker,
        running.filter(({ id }) => !gone.has(id)),
        now,
      ) == null
    );
  };
  return isEnough(borrowers)
    ? cheapest(borrowers, borrowers, isEnough, now)
    : [];
}

function borrowed(job: Job, worker: Worker): number {
  if (job.class !== "gate") return 0;
  return Math.max(0, heldBy(job, worker) - shareOf(job, worker));
}

export function besideOn(
  { id }: Job,
  worker: Worker,
  inUse: Array<Job>,
): Array<Job> {
  return inUse.filter(
    (other) =>
      other.worker === worker.name &&
      other.state !== "queued" &&
      (other.isHeld === true
        ? !isPlanted("regrant-over-held")
        : other.id !== id),
  );
}

export function regrantOf(
  job: Job,
  plan: Array<number>,
  worker: Worker,
  others: Array<Job>,
  queued: Array<Job>,
  now = Date.now(),
): Regrant | null {
  const fit = isPlanted("regrant-from-pooled-fit")
    ? worker.fits[partOf(job.label)]
    : fitFor(worker, job);
  if (fit == null || job.workers == null) return null;
  const sized = isPlanted("last-plan-sizing") ? (job.plan ?? []) : plan;
  if (job.class === "gate")
    return gateRegrant(job, fit, sized, worker, { others, queued, now });
  const critical = criticalOf(sized);
  const widest = widestOf(fit, job.workers, sized.length);
  let held = 0;
  for (const other of others) held += heldBy(other, worker);
  const room = agentLimit(job, worker) - held;
  let workers = Math.min(widest, critical ?? widest);
  if (isPlanted("grant-for-planned-workers")) {
    const current = admitted(job, worker);
    while (workers > 1 && need(fit, workers) > Math.max(room, current))
      workers--;
    const memory = Math.max(current, need(fit, workers));
    return {
      memory,
      workers,
      critical,
      reserved: 0,
      borrowed: memory,
      victims: [],
    };
  }
  const left = room - gatesQueuedFor(worker, queued);
  while (workers > 1 && need(fit, workers, 0) > left) workers--;
  const ran = partWorkers(
    fastPart(job.label.replace(/^fast /, "")),
    sized,
    worker.cpus,
    workers,
  );
  const memory = need(fit, ran, 0);
  return {
    memory,
    workers: ran,
    critical,
    reserved: 0,
    borrowed: memory,
    victims: [],
  };
}

function gateRegrant(
  job: Job,
  fit: Fit,
  sized: Array<number>,
  worker: Worker,
  {
    others,
    queued,
    now,
  }: { others: Array<Job>; queued: Array<Job>; now: number },
): Regrant {
  const current = admitted(job, worker);
  const share = withinCapacity(shareOf(job, worker), worker);
  const critical = criticalOf(sized);
  const tail = tailFor(fit, sized.length);
  const widest = widestOf(fit, job.workers ?? 1, sized.length, 1);
  let workers = Math.min(widest, critical ?? widest);
  const target = need(fit, workers, tail);
  const isBeyond =
    isColdPlan(fit, sized.length) && !isPlanted("preempt-within-reservation");
  const ceiling = canBorrow(job, worker, queued)
    ? worker.capacity
    : Math.max(current, share, isBeyond ? target : 0);
  let held = 0;
  for (const other of others) held += heldBy(other, worker);
  const free = worker.capacity - held;
  const wanted = Math.min(target, ceiling);
  const victims =
    free < wanted ? regrantVictims(others, worker, wanted - free, now) : [];
  let freed = 0;
  for (const victim of victims) freed += heldBy(victim, worker);
  const room = Math.min(free + freed, ceiling);
  while (workers > 2 && need(fit, workers, tail) > Math.max(room, current))
    workers--;
  const memory = Math.max(current, need(fit, workers, tail));
  const reserved = Math.min(memory, share);
  return {
    memory,
    workers,
    critical,
    reserved,
    borrowed: memory - reserved,
    victims,
  };
}

function regrantVictims(
  others: Array<Job>,
  worker: Worker,
  needed: number,
  now: number,
): Array<Job> {
  const order = ["background", "device", "fast"];
  const borrowers = others
    .filter(
      (job) =>
        job.class !== "gate" &&
        job.state === "running" &&
        !isProtected(job, now),
    )
    .toSorted(
      (left, right) =>
        order.indexOf(left.class) - order.indexOf(right.class) ||
        (right.started ?? 0) - (left.started ?? 0),
    );
  const victims: Array<Job> = [];
  let freed = 0;
  for (const job of borrowers) {
    if (freed >= needed) break;
    victims.push(job);
    freed += heldBy(job, worker);
  }
  return victims;
}

function gatesQueuedFor(worker: Worker, queued: Array<Job>): number {
  if (isPlanted("regrant-over-queued-gate")) return 0;
  let needed = 0;
  for (const gate of queued)
    if (gate.class === "gate" && canRun(gate, worker))
      needed += gateFloor(gate, worker);
  return needed;
}

export function canBorrow(
  gate: Job,
  worker: Worker,
  queued: Array<Job>,
): boolean {
  return (
    isPlanted("borrow-over-queued") ||
    queued.every(
      (other) =>
        other.id === gate.id ||
        other.class === "gate" ||
        isCanary(other) ||
        !canRun(other, worker),
    )
  );
}

export function grantOf(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  reserved: Job | null = null,
  canTakeIdle = true,
): number {
  const floor = fastFloor(job, worker);
  if (floor != null)
    return Math.max(
      floor,
      Math.min(
        fastKnee(job, worker),
        beyondReserved(job, reserved, worker, running),
      ),
    );
  const share = admitted(job, worker);
  const left = besideKept(job, worker, running);
  if (left != null && left < share) return left;
  if (!canTakeIdle || job.class !== "gate" || isPlanted("no-idle-borrow"))
    return share;
  let agents = 0;
  for (const other of running)
    agents +=
      other.class === "gate" ? borrowed(other, worker) : heldBy(other, worker);
  const idle = worker.capacity - worker.reserve - agents;
  return Math.min(wantOf(job, worker), share + Math.max(0, idle));
}

function agentLimit(job: Job, worker: Worker, isOver = false): number {
  return (!isOver || !isPlanted("oversized-while-lent")) &&
    worker.lends &&
    (job.preempted == null || !isPlanted("no-reborrow")) &&
    !isPlanted("no-reserve-borrow")
    ? worker.capacity
    : worker.capacity - worker.reserve;
}

export function fastFloor(
  job: Job,
  worker: Pick<Worker, "capacity" | "reserve" | "fits" | "gateFits">,
): number | null {
  const fit = fitFor(worker, job);
  const plan = job.plan ?? [];
  if (
    fit == null ||
    plan.length === 0 ||
    job.class !== "fast" ||
    job.state !== "queued" ||
    isPlanted("fast-full-estimate")
  )
    return null;
  const full = agentAdmitted(job, worker);
  const most =
    job.workers == null ? 1 : fittedWorkers(fit, job.workers, plan, full);
  return kneeFloor(fit, plan, most, full, 1.25);
}

export function fastKnee(job: Job, worker: Worker): number {
  const fit = fitFor(worker, job);
  const full = admitted(job, worker);
  if (fit == null || job.plan == null || isPlanted("fast-most-that-fits"))
    return full;
  return kneeFloor(
    fit,
    job.plan,
    workersFor(job, worker, full) ?? 1,
    full,
    1.1,
  );
}

function kneeFloor(
  fit: Fit,
  plan: Array<number>,
  most: number,
  full: number,
  ratio: number,
): number {
  const bound = ratio * makespan(plan, most);
  for (let workers = 2; workers < most; workers++)
    if (makespan(plan, workers) <= bound)
      return Math.min(full, need(fit, workers));
  return full;
}

export function keptRefusal(worker: Worker): string | null {
  if (!isPlanted("unclamped-kept")) return null;
  const device = largestDevice(worker.devices);
  const room = agentRoom(worker);
  return device === 0 ||
    worker.fastKeep <= 0 ||
    room - worker.fastKeep >= device
    ? null
    : `${worker.host}: the ${worker.fastKeep} MB kept for a fast job's floor would leave ${Math.max(0, room - worker.fastKeep)} MB of the ${room} MB agents may use there, ${roomSource(worker)}, less than its largest device job's ${device} MB`;
}

export function keptOf(worker: Worker): number {
  if (isPlanted("unclamped-kept")) return worker.fastKeep;
  const room = agentRoom(worker) - largestDevice(worker.devices);
  return Math.max(0, Math.min(worker.fastKeep, room));
}

export function keptClamp(worker: Worker): string | null {
  const kept = keptOf(worker);
  if (kept >= worker.fastKeep) return null;
  return `${worker.host}: the ${worker.fastKeep} MB its fast jobs' samples ask to keep for a fast job's floor is clamped to ${kept} MB, so the ${agentRoom(worker)} MB agents may use there, ${roomSource(worker)}, still holds its largest device job's ${largestDevice(worker.devices)} MB`;
}

function agentRoom(worker: Worker): number {
  return worker.lends && !isPlanted("kept-beside-reservation")
    ? worker.capacity
    : worker.capacity - worker.reserve;
}

function roomSource(worker: Worker): string {
  return worker.lends && !isPlanted("kept-beside-reservation")
    ? `its ${worker.capacity} MB with the gate's ${worker.reserve} MB reservation lent`
    : `its ${worker.capacity} MB less the gate's ${worker.reserve} MB reservation`;
}

function neededBy(job: Job, worker: Worker): number {
  if (job.class === "gate" && isPlanted("full-want"))
    return wantOf(job, worker);
  return fastFloor(job, worker) ?? admitted(job, worker);
}

function preemptedBeside(job: Job, running: Array<Job>): Array<Job> {
  return job.preempted == null || isPlanted("preempted-borrow-together")
    ? []
    : running.filter(
        (other) => other.class !== "gate" && other.preempted != null,
      );
}

function heldTogether(jobs: Array<Job>, worker: Worker): number {
  let held = 0;
  for (const job of jobs) held += heldBy(job, worker);
  return held;
}

function freeFor(job: Job, worker: Worker, running: Array<Job>): number {
  let held = 0;
  let agents = 0;
  for (const other of running) {
    const memory = heldBy(other, worker);
    held += memory;
    agents += other.class === "gate" ? borrowed(other, worker) : memory;
  }
  const kept = heldTogether(preemptedBeside(job, running), worker);
  return Math.min(
    agentLimit(job, worker) - agents,
    worker.capacity - held,
    kept === 0 ? Infinity : worker.capacity - worker.reserve - kept,
  );
}

function isCanary(job: Job): boolean {
  return job.canary === true && !isPlanted("canary-honors-reservation");
}

function beyondReserved(
  job: Job,
  reserved: Job | null,
  worker: Worker,
  running: Array<Job>,
): number {
  const free = freeFor(job, worker, running);
  if (
    reserved == null ||
    reserved.id === job.id ||
    isCanary(job) ||
    isPlanted("fast-ignores-reservation")
  )
    return free;
  const left = free - admitted(reserved, worker);
  const isTogether =
    reserved.preempted != null &&
    preemptedBeside(job, [job]).length > 0 &&
    !isPlanted("preempted-passes-reserved");
  return isTogether
    ? Math.min(
        left,
        worker.capacity -
          worker.reserve -
          heldTogether(preemptedBeside(job, running), worker) -
          admitted(reserved, worker),
      )
    : left;
}

function oversizedBlocker(
  job: Job,
  worker: Worker,
  isOver: boolean,
): string | null {
  const name = worker.host;
  const needed = neededBy(job, worker);
  if (needed > worker.capacity)
    return `${name}: ${needed} MB is more than its ${worker.capacity} MB capacity`;
  const room = worker.capacity - worker.reserve;
  if (
    isOver &&
    job.limit > OVERSIZED_LIMIT &&
    (!worker.lends || isPlanted("oversized-while-lent")) &&
    !isPlanted("oversized")
  )
    return `${name}: ${needed} MB is more than the ${room} MB outside the gate's ${worker.reserve} MB reservation, and a gate needs that reservation now, so a job that large waits for the gate unless its run limit is at most ${OVERSIZED_LIMIT} s`;
  return null;
}

function togetherBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  const needed = neededBy(job, worker);
  const room = worker.capacity - worker.reserve;
  const kept = preemptedBeside(job, running);
  const held = heldTogether(kept, worker);
  return held > 0 && held + needed > room
    ? `${worker.host}: ${needed} MB doesn't fit beside ${held} of the ${room} MB outside the gate's ${worker.reserve} MB reservation: a gate stopped this job once, so none stops it again, as with ${kept.map((other) => describe(other, now)).join(", ")}, and such jobs don't borrow the reservation together`
    : null;
}

function memoryBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  const name = worker.host;
  let held = 0;
  let agents = 0;
  for (const other of running) {
    const memory = heldBy(other, worker);
    held += memory;
    agents += other.class === "gate" ? borrowed(other, worker) : memory;
  }
  const needed = neededBy(job, worker);
  const holders = running
    .map((other) => `${describe(other, now)} with ${heldBy(other, worker)} MB`)
    .join(", ");
  if (job.class === "gate")
    return held > 0 &&
      held + needed > worker.capacity &&
      (needed > admitted(job, worker) ||
        besideKept(job, worker, running) == null)
      ? `${name}: ${needed} MB doesn't fit beside ${held} of ${worker.capacity} MB held by ${holders}`
      : null;
  const room = worker.capacity - worker.reserve;
  const limit = agentLimit(job, worker, needed > room);
  const reservation =
    worker.reserve > 0
      ? `, outside the gate's ${worker.reserve} MB reservation,`
      : "";
  const oversized = oversizedBlocker(job, worker, held === 0 && needed > room);
  if (oversized != null) return oversized;
  const together = togetherBlocker(job, worker, running, now);
  if (together != null) return together;
  if (agents > 0 && agents + needed > limit)
    return `${name}: ${needed} MB doesn't fit beside ${agents} of ${limit} MB${reservation} held by ${holders}`;
  if (held > 0 && held + needed > worker.capacity)
    return `${name}: ${needed} MB doesn't fit beside ${held} of ${worker.capacity} MB held by ${holders}`;
  return null;
}

function gigabytes(megabytes: number): string {
  return `${(megabytes / 1000).toFixed(1)} GB`;
}

function footprintsOf(rows: Array<{ label: string; disk: number }>): {
  footprints: Record<string, number>;
  largest: { label: string; size: number; count: number };
} {
  const samples = new Map<string, Array<number>>();
  for (const { label, disk } of rows) {
    const list = samples.get(partOf(label)) ?? [];
    if (list.length < 20) list.push(disk);
    samples.set(partOf(label), list);
  }
  const footprints: Record<string, number> = {};
  let largest = { label: "", size: 0, count: 0 };
  if (isPlanted("static-disk-floor")) return { footprints, largest };
  for (const [label, list] of samples) {
    if (list.length < MEASURED_RUNS) continue;
    const size = Math.max(...list);
    footprints[label] = size;
    if (size > largest.size) largest = { label, size, count: list.length };
  }
  return { footprints, largest };
}

function diskNeed(job: Job, worker: Worker): number {
  if (job.class !== "gate" && isPlanted("slots-disk-floor"))
    return worker.diskFloor;
  const need =
    DISK_MARGIN + (worker.footprints[partOf(job.label)] ?? DISK_FOOTPRINT);
  return job.class === "gate" ? need : Math.min(need, worker.diskFloor);
}

function diskBlocker(job: Job, worker: Worker): string | null {
  if (worker.disk == null || isPlanted("no-disk-floor")) return null;
  const need = diskNeed(job, worker);
  if (worker.disk.free >= need) return null;
  const floor =
    job.class === "gate"
      ? `${gigabytes(need)} a gate part needs (${DISK_MARGIN} MB margin + ${need - DISK_MARGIN} MB for its checkout)`
      : `${gigabytes(need)} agent floor (${worker.diskSource})`;
  return `${worker.host}: ${gigabytes(worker.disk.free)} of disk is free, below the ${floor}; the worker reclaims build output from idle checkouts`;
}

export function reclaimTarget(worker: Worker): number | null {
  if (worker.disk == null) return null;
  const { free, total } = worker.disk;
  const start = Math.max(Math.round(total * 0.15), 2 * worker.diskFloor);
  if (free >= start) return null;
  return Math.max(Math.round(total * 0.2), 3 * worker.diskFloor);
}

function fastBlocker(
  job: Job,
  worker: Worker,
  agents: Array<Job>,
  reserved: number,
  now: number,
): string | null {
  if (
    job.class === "gate" ||
    job.class === "fast" ||
    isCanary(job) ||
    worker.fastIdle ||
    worker.slots - reserved < 2
  )
    return null;
  const name = worker.host;
  const slow = agents.filter((other) => other.class !== "fast");
  if (slow.length >= worker.slots - reserved - 1 && !isPlanted("no-fast-slot"))
    return `${name}: ${slow.length} of its ${worker.slots - reserved} agent slots are taken by ${slow.map((other) => describe(other, now)).join(", ")}, and the last is kept for fast jobs`;
  const isReserved =
    now - job.submitted >= seconds(job.wait) / 2 &&
    !isPlanted("kept-holds-reserved");
  const isAged =
    now - job.submitted >= seconds(KEEP_AGING) && !isPlanted("no-keep-aging");
  if (
    isReserved ||
    isAged ||
    keptOf(worker) <= 0 ||
    agents.some((other) => other.class === "fast") ||
    isPlanted("no-fast-memory")
  )
    return null;
  let held = 0;
  for (const other of agents) held += heldBy(other, worker);
  const room =
    job.preempted != null && isPlanted("no-reborrow")
      ? worker.capacity - worker.reserve
      : agentRoom(worker);
  const needed = admitted(job, worker);
  return held + needed + keptOf(worker) > room
    ? `${name}: ${needed} MB beside ${held} MB would leave less than the ${keptOf(worker)} MB kept for a fast job's floor, of the ${room} MB agents may use there, ${roomSource(worker)}, until it has been queued ${KEEP_AGING / 60} min`
    : null;
}

export function keepOutgrown(job: Job, workers: Array<Worker>): string | null {
  if (job.class === "gate" || job.class === "fast" || isCanary(job))
    return null;
  const matching = workers.filter((worker) => canRun(job, worker));
  const outgrown = matching.filter(
    (worker) =>
      keptOf(worker) > 0 &&
      admitted(job, worker) + keptOf(worker) > agentRoom(worker),
  );
  if (
    matching.length === 0 ||
    outgrown.length < matching.length ||
    isPlanted("silent-keep")
  )
    return null;
  return `job ${job.id} needs ${outgrown.map((worker) => `${admitted(job, worker)} MB on ${worker.host}, which with the ${keptOf(worker)} MB kept there for a fast job's floor is more than the ${agentRoom(worker)} MB agents may use`).join("; ")}, so the keep holds it until it has been queued ${KEEP_AGING / 60} min, and then it starts once its own memory is free`;
}

function canaryBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  return (
    deviceBlocker(job, worker, running, now) ??
    (worker.level < MINIMUM_LEVEL
      ? `${worker.host}: its memory level is ${worker.level}, below ${MINIMUM_LEVEL}`
      : null)
  );
}

function ownBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
): string | null {
  if (isPlanted("beside-own-attempt")) return null;
  const old = running.find(
    ({ id, isHeld }) => isHeld === true && id === job.id,
  );
  return old == null
    ? null
    : `${worker.host}: its attempt ${old.attempt} is still being stopped there`;
}

export function blocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  const name = worker.host;
  const own = ownBlocker(job, worker, running);
  if (own != null) return own;
  const taking = isPlanted("held-without-slot")
    ? running.filter(({ isHeld }) => isHeld !== true)
    : running;
  if (taking.length >= worker.slots)
    return `${name}: all ${worker.slots} slots are taken by ${taking.map((other) => describe(other, now)).join(", ")}`;
  if (isCanary(job) && !isPlanted("canary-data-blockers"))
    return canaryBlocker(job, worker, running, now);
  const reserved = gateSlotsOf(worker);
  const agents = taking.filter((other) => other.class !== "gate");
  if (
    job.class !== "gate" &&
    !isCanary(job) &&
    agents.length >= worker.slots - reserved
  )
    return `${name}: ${agents.length} of its ${worker.slots} slots are taken by ${agents.map((other) => describe(other, now)).join(", ")}, and ${reserved} are kept for the gate's parts`;
  const kept = fastBlocker(job, worker, agents, reserved, now);
  if (kept != null) return kept;
  const device = deviceBlocker(job, worker, running, now);
  if (device != null) return device;
  if (worker.level < MINIMUM_LEVEL)
    return `${name}: its memory level is ${worker.level}, below ${MINIMUM_LEVEL}`;
  const disk = diskBlocker(job, worker);
  if (disk != null) return disk;
  const gate = running.find((other) => other.class === "gate");
  if (gate != null && job.class !== "gate") {
    const cores = coreBlocker(job, worker, running);
    if (cores != null)
      return `${name}: a gate runs there, ${describe(gate, now)}, and ${cores}`;
  }
  return memoryBlocker(job, worker, running, now);
}

export function plannedCores(job: Job, worker: Worker): number {
  const planned =
    job.class === "gate" || job.class === "fast"
      ? (job.given ?? job.workers ?? DEFAULT_CORES)
      : (worker.cores[job.label] ?? DEFAULT_CORES);
  return Math.min(worker.cpus, Math.max(1, Math.round(planned)));
}

function coreBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
): string | null {
  if (isPlanted("one-beside"))
    return (job.class === "fast" || job.class === "device") &&
      running.every((other) => other.class === "gate")
      ? null
      : "only one fast part or device job runs beside a gate";
  if (isPlanted("cores-ignored")) return null;
  let used = 0;
  for (const other of running) used += plannedCores(other, worker);
  const needed = plannedCores(job, worker);
  return used + needed > worker.cpus
    ? `its ${needed} planned cores beside the ${used} planned there would pass its ${worker.cpus}`
    : null;
}

function endOf(job: Job, now: number): number {
  return (job.started ?? now) + seconds(job.limit);
}

function headStart(
  head: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): { at: number; left: Array<Job> } | null {
  const ending = running.toSorted(
    (left, right) => endOf(left, now) - endOf(right, now),
  );
  for (const [index, job] of ending.entries()) {
    const left = ending.slice(index + 1);
    if (blocker(head, worker, left, now) == null)
      return { at: endOf(job, now), left };
  }
  return null;
}

export function doesDelayHead(
  job: Job,
  head: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
  duration = seconds(job.limit),
): boolean {
  if (isPlanted("greedy-backfill")) return false;
  const start = headStart(head, worker, running, now);
  if (start == null || now + duration <= start.at) return false;
  const passer: Job = {
    ...job,
    state: "running",
    worker: worker.name,
    started: now,
  };
  return blocker(head, worker, [...start.left, passer], now) != null;
}

function isEligible(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): boolean {
  return (
    canRun(job, worker) &&
    checkoutHolder(job, running) == null &&
    deviceBlocker(job, worker, running, now) == null
  );
}

function isPassable(
  job: Job,
  head: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): boolean | null {
  if (job.class === "gate")
    return isPlanted("gate-behind-skipped") ? null : true;
  if (isPlanted("no-backfill")) return null;
  return !doesDelayHead(job, head, worker, running, now);
}

export function gateSlotsOf(worker: Worker): number {
  if (isPlanted("no-gate-slots")) return 0;
  const agents = Math.min(
    isPlanted("one-agent-slot") ? 1 : 2,
    isPlanted("last-slot-to-gate")
      ? worker.slots - 1
      : Math.max(1, worker.slots - 1),
  );
  return Math.max(0, Math.min(worker.gateSlots, worker.slots - agents));
}

function reservationLine(
  queued: Array<Job>,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Array<Job> {
  if (isPlanted("no-reservation")) return [];
  return queued
    .filter(
      (job) =>
        job.class !== "gate" &&
        !isCanary(job) &&
        (isPlanted("reserve-any-blocker")
          ? canRun(job, worker)
          : isEligible(job, worker, running, now)) &&
        now - job.submitted >= seconds(job.wait) / 2,
    )
    .toSorted(
      (left, right) => left.submitted - right.submitted || left.id - right.id,
    );
}

export function reservedOn(
  queued: Array<Job>,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Job | null {
  return reservationLine(queued, worker, running, now)[0] ?? null;
}

function doesHold(
  other: Job,
  job: Job,
  worker: Worker,
  reservedAt: number,
  now: number,
): boolean {
  if (
    other.worker !== worker.name ||
    other.state === "queued" ||
    other.class === "gate" ||
    other.started == null ||
    isPreemptable(other, job, worker, now)
  )
    return false;
  return (
    other.started <= reservedAt ||
    (other.submitted <= job.submitted && !isPlanted("ahead-ends-bound")) ||
    isPlanted("reserved-slides")
  );
}

export function ceilingOf(job: Job): number {
  const since = isPlanted("bound-from-submit")
    ? job.submitted
    : Math.max(job.submitted, job.queued ?? 0);
  return since + seconds(job.wait);
}

export function isPastWait(job: Job, now: number): boolean {
  return !isPlanted("wait-bound") && now > ceilingOf(job);
}

function lastHolder(
  job: Job,
  worker: Worker,
  live: Array<Job>,
  reservedAt: number,
  now: number,
): { until: number; behind: Job | null } {
  let bound: { until: number; behind: Job | null } = {
    until: reservedAt + LIMIT_GRACE,
    behind: null,
  };
  for (const other of live) {
    if (!doesHold(other, job, worker, reservedAt, now)) continue;
    const until = (other.started ?? 0) + seconds(other.limit) + LIMIT_GRACE;
    if (until > bound.until) bound = { until, behind: other };
  }
  return bound;
}

export function reservedUntil(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
  { joined = 0, held = 0, promised = 0 } = {},
): {
  until: number;
  promised: number;
  behind: Job | null;
  ceiling: number;
} | null {
  if (isPlanted("reserved-expires")) return null;
  const queued = live.filter(({ state }) => state === "queued");
  for (const worker of workers) {
    const line = reservationLine(
      queued,
      worker,
      live.filter(
        ({ state, worker: name }) =>
          state !== "queued" &&
          (name === worker.name || isPlanted("line-from-every-host")),
      ),
      now,
    ).slice(0, 2);
    if (line.every(({ id }) => id !== job.id)) continue;
    const ceiling = ceilingOf(job);
    const head = line[0];
    if (head != null && head.id !== job.id)
      return { until: ceiling, promised: ceiling, behind: head, ceiling };
    const reservedAt = Math.max(ceiling - seconds(job.wait) / 2, joined);
    const bound = lastHolder(job, worker, live, reservedAt, now);
    const base = isPlanted("gate-over-current")
      ? bound.until
      : Math.max(bound.until, promised);
    return {
      behind: bound.behind,
      until: Math.min(ceiling, base + held),
      promised: base,
      ceiling,
    };
  }
  return null;
}

export function doesGateHold(
  job: Job,
  worker: Worker,
  live: Array<Job>,
  now: number,
): boolean {
  const running = live.filter(
    (other) => other.worker === worker.name && other.state !== "queued",
  );
  const isAny = isPlanted("any-gate-extends");
  const holding = running.filter(
    (other) =>
      (other.isHeld === true && !isPlanted("no-held-extension")) ||
      (other.class === "gate" && (isAny || other.canary !== true)),
  );
  if (holding.length === 0) return false;
  if (isAny) return true;
  const isGateQueued =
    !isPlanted("unlent-uncredited") &&
    live.some(
      (other) =>
        other.state === "queued" &&
        other.class === "gate" &&
        canRun(other, worker),
    );
  const kept = running.filter(
    (other) => other.isHeld === true || !isPreemptable(other, job, worker, now),
  );
  return (
    blocker(job, { ...worker, lends: !isGateQueued }, kept, now) != null &&
    blocker(
      job,
      { ...worker, lends: true },
      kept.filter((other) => !holding.includes(other)),
      now,
    ) == null
  );
}

export type Reservation = {
  joined: number | null;
  gate: number;
  promised: number;
};

export function newReservation(): Reservation {
  return { joined: null, gate: 0, promised: 0 };
}

export function creditGate(
  reservation: Reservation,
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
  elapsed: number,
): void {
  if (
    reservation.joined != null &&
    !isPlanted("no-gate-extension") &&
    workers.some(
      (worker) =>
        isOnline(worker, now) &&
        canRun(job, worker) &&
        doesGateHold(job, worker, live, now),
    )
  )
    reservation.gate += elapsed;
}

export function renewReservation(
  reservation: Reservation,
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): ReturnType<typeof reservedUntil> {
  const reserved = reservedUntil(job, workers, live, now, {
    joined: reservation.joined ?? now,
    held: reservation.gate,
    promised: isPlanted("bound-shrinks") ? 0 : reservation.promised,
  });
  if (reserved != null) {
    reservation.joined ??= now;
    reservation.promised = reserved.promised;
  } else if (!isPlanted("rejoin-keeps-join"))
    Object.assign(reservation, newReservation());
  return reserved;
}

function canPassReserved(
  job: Job,
  reserved: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): boolean {
  if (job.class === "gate") return !isPlanted("gate-behind-skipped");
  if (isCanary(job)) return true;
  if (isPlanted("pass-reserved-head"))
    return (
      job.longest != null &&
      !doesDelayHead(job, reserved, worker, running, now, job.longest)
    );
  const isKeptSlot =
    job.class === "fast" &&
    worker.slots - gateSlotsOf(worker) >= 2 &&
    running.every((other) => other.class !== "fast") &&
    !isPlanted("reserve-kept-slot");
  return (
    isKeptSlot &&
    beyondReserved(job, reserved, worker, running) >=
      (fastFloor(job, worker) ?? admitted(job, worker))
  );
}

export function lenderFor(
  job: Job,
  worker: Worker,
  queued: Array<Job>,
): Worker {
  if (!worker.lends || !isPlanted("hold-behind-preempted")) return worker;
  const isBehindBarred = queued.some(
    (other) =>
      other.id !== job.id &&
      other.class !== "gate" &&
      other.preempted != null &&
      other.submitted < job.submitted &&
      canRun(other, worker),
  );
  return isBehindBarred ? { ...worker, lends: false } : worker;
}

export type Decision = {
  gate: Job | null;
  victims: Array<Job>;
  choice: VictimChoice | null;
  running: Array<Job>;
  job: Job | null;
  host: Worker;
  memory: number;
  given: number | null;
  passed: Array<Job>;
  reserved: Job | null;
};

export function decide(
  worker: Worker,
  live: Array<Job>,
  now: number,
  { isDrained }: { isDrained: boolean },
): Decision {
  const queued = live.filter(({ state }) => state === "queued");
  const gate =
    queued.find((job) => job.class === "gate" && canRun(job, worker)) ?? null;
  const lender = { ...worker, lends: gate == null };
  const onHost = live.filter(
    (job) => job.worker === worker.name && job.state !== "queued",
  );
  const settled = onHost.filter(({ isReleasing }) => isReleasing !== true);
  const choice =
    gate == null || isDrained || isPlanted("no-preempt")
      ? null
      : victimChoice(gate, lender, settled, now);
  const isGateNext =
    gate != null &&
    ((choice?.victims.length ?? 0) > 0 ||
      blocker(gate, lender, settled, now) == null ||
      isPlanted("queued-gate-defers"));
  const reserved =
    isGateNext || isDrained ? null : reservedOn(queued, lender, settled, now);
  const victims =
    reserved == null
      ? (choice?.victims ?? [])
      : reservedVictims(reserved, lender, settled, now);
  const preemptor = victims.length > 0 ? reserved : null;
  const gone = new Set(victims.map(({ id }) => id));
  const running = [
    ...onHost.filter(({ id, isHeld }) => isHeld === true || !gone.has(id)),
    ...victims.map((job) => ({ ...job, state: "stopping" as const })),
  ];
  const job = pick(
    queued.filter(
      ({ id, canary }) => !gone.has(id) && (!isDrained || canary === true),
    ),
    lender,
    running,
    now,
  );
  if (job == null)
    return {
      gate,
      victims,
      choice,
      running,
      job,
      host: lender,
      memory: 0,
      given: null,
      passed: [],
      reserved: preemptor,
    };
  const host = lenderFor(job, lender, queued);
  const memory = grantOf(
    job,
    host,
    running,
    reservedOn(queued, host, running, now),
    canBorrow(job, host, [...queued, ...victims]),
  );
  return {
    gate,
    victims,
    choice,
    running,
    job,
    host,
    memory,
    given: workersFor(job, host, memory),
    passed:
      job.class === "gate" && isPlanted("gate-restarts-wait")
        ? queued.filter(
            (other) =>
              other.class !== "gate" && !isCanary(other) && canRun(other, host),
          )
        : [],
    reserved: preemptor,
  };
}

export function pick(
  queued: Array<Job>,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Job | null {
  const ordered = queued
    .filter((job) => isEligible(job, worker, running, now))
    .toSorted(byRank(now, tiersOf(queued, running)));
  const reserved = reservedOn(queued, worker, running, now);
  if (reserved != null)
    return (
      ordered.find(
        (job) =>
          (job.id === reserved.id ||
            canPassReserved(job, reserved, worker, running, now)) &&
          blocker(job, lenderFor(job, worker, queued), running, now) == null,
      ) ?? null
    );
  let head: Job | null = null;
  for (const job of ordered) {
    const passable =
      head == null ? true : isPassable(job, head, worker, running, now);
    if (passable == null) return null;
    if (!passable) continue;
    if (blocker(job, lenderFor(job, worker, queued), running, now) == null)
      return job;
    head ??= job;
  }
  return null;
}

function queuedReason(
  job: Job,
  worker: Worker,
  live: Array<Job>,
  running: Array<Job>,
  now: number,
): string {
  const order = byRank(
    now,
    tiersOf(
      live.filter((other) => other.state === "queued"),
      running,
    ),
  );
  const reserved = reservedOn(
    live.filter((other) => other.state === "queued"),
    worker,
    running,
    now,
  );
  if (
    reserved != null &&
    reserved.id !== job.id &&
    !canPassReserved(job, reserved, worker, running, now)
  )
    return `${worker.host}: ${describe(reserved, now)} has waited half its ${reserved.wait} s queue limit, so it holds the host's next slot and memory`;
  const ahead = live
    .filter(
      (other) =>
        other.state === "queued" &&
        other.id !== job.id &&
        isEligible(other, worker, running, now) &&
        order(other, job) < 0,
    )
    .toSorted(order);
  const head = ahead.find(
    (other) => blocker(other, worker, running, now) != null,
  );
  if (
    head != null &&
    job.class !== "gate" &&
    doesDelayHead(job, head, worker, running, now)
  )
    return `${worker.host}: queued behind ${describe(head, now)}, which can't start yet and would start later if this job started now`;
  const next = ahead.find(
    (other) => blocker(other, worker, running, now) == null,
  );
  return next == null
    ? `${worker.host}: about to start`
    : `${worker.host}: queued behind ${describe(next, now)}`;
}

export function explain(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): string {
  const candidates = workers.filter((worker) => hasDims(job, worker));
  const wanted = [
    ...Object.entries(job.dims).map(([key, value]) => `${key}=${value}`),
    ...job.devices.map((device) => `device ${device}`),
  ].join(" ");
  if (candidates.length === 0)
    return `no worker has ${wanted || "these dimensions"}${job.staged == null ? "" : ` on ${job.staged.join(" or ")}`}`;
  const reasons: Array<string> = [];
  for (const worker of candidates) {
    if (!isOnline(worker, now)) {
      reasons.push(
        `${worker.host}: its worker hasn't polled for ${minutes(worker.seen, now)}`,
      );
      continue;
    }
    const mismatch = toolchainMismatch(job, worker);
    if (mismatch != null) {
      reasons.push(mismatch);
      continue;
    }
    const running = live.filter(
      (other) => other.worker === worker.name && other.state !== "queued",
    );
    const holder = checkoutHolder(job, running);
    if (holder != null) {
      reasons.push(
        `${worker.host}: checkout ${job.checkout} is in use by ${describe(holder, now)}`,
      );
      continue;
    }
    const queued = live.filter((other) => other.state === "queued");
    reasons.push(
      blocker(job, lenderFor(job, worker, queued), running, now) ??
        queuedReason(job, worker, live, running, now),
    );
  }
  return reasons.join("; ");
}
