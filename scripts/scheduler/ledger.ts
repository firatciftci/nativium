import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Offer } from "./devices.ts";
import { AGING, isPlanted, scale, WORKER_TTL } from "./shared.ts";

const SCHEMA = 6;
const MIGRATIONS: Record<number, string> = {
  2: "ALTER TABLE jobs ADD COLUMN peak INTEGER NOT NULL DEFAULT 0;",
  3: "",
  4: "",
  5: "",
};
const OVERSIZED_LIMIT = 300;
const MEASURED_RUNS = 5;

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
  limit: number;
  memory: number;
  command: Array<string>;
  env: Record<string, string>;
  nice: number;
  wait: number;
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
};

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
  reserve: number;
  reserveSource: string;
};

export const EXCLUSIVE: Record<string, string> = {
  coresimulator: "ios",
  adb: "android",
};

export const MINIMUM_LEVEL = 40;

type Row = Record<string, string | number | null>;

function toJob(row: Row): Job {
  const spec = JSON.parse(String(row.spec)) as Omit<Spec, "devices"> & {
    devices?: Array<string>;
  };
  return {
    ...spec,
    devices: spec.devices ?? [],
    id: Number(row.id),
    state: row.state as State,
    worker: row.worker == null ? null : String(row.worker),
    attempt: Number(row.attempt),
    submitted: Number(row.submitted),
    started: row.started == null ? null : Number(row.started),
    exit: row.exit == null ? null : Number(row.exit),
    uploaded: Number(row.uploaded),
    size: Number(row.size),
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
    reserve: 0,
    reserveSource: "",
  };
}

export class Ledger {
  readonly db: DatabaseSync;

  constructor(state: string) {
    mkdirSync(state, { recursive: true });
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
        peak INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chunks (
        job INTEGER NOT NULL,
        start INTEGER NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (job, start)
      );
      CREATE INDEX IF NOT EXISTS live ON jobs (state) WHERE state != 'done';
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
        level INTEGER NOT NULL,
        seen INTEGER NOT NULL
      );
    `);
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
        `${steps.join("\n")}\nDROP TABLE IF EXISTS workers;\nPRAGMA user_version = ${SCHEMA};`,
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
    const { lastInsertRowid } = this.db
      .prepare(
        "INSERT INTO jobs (spec, state, submitted) VALUES (?, 'queued', ?)",
      )
      .run(JSON.stringify(spec), now);
    return Number(lastInsertRowid);
  }

  job(id: number): Job | null {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return row == null ? null : toJob(row as Row);
  }

  live(): Array<Job> {
    const sizes = new Map<string, number | null>();
    return this.db
      .prepare("SELECT * FROM jobs WHERE state != 'done' ORDER BY id")
      .all()
      .map((row) => {
        const job = toJob(row as Row);
        const key = `${job.class}\n${job.label}`;
        if (!sizes.has(key))
          sizes.set(key, this.measured(job.class, job.label));
        const measured = sizes.get(key) ?? job.memory;
        return {
          ...job,
          memory: Math.max(measured, Number((row as Row).peak)),
        };
      });
  }

  measured(klass: Class, label: string): number | null {
    if (isPlanted("declared")) return null;
    const { peak, count } = this.db
      .prepare(
        "SELECT MAX(peak) AS peak, COUNT(*) AS count FROM (SELECT peak FROM jobs WHERE state = 'done' AND peak > 0 AND json_extract(spec, '$.class') = ? AND json_extract(spec, '$.label') = ? ORDER BY id DESC LIMIT 20)",
      )
      .get(klass, label) as { peak: number | null; count: number };
    return peak == null || count < MEASURED_RUNS ? null : Math.ceil(peak * 1.1);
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
        return { ...worker, ...this.reserve(worker) };
      });
  }

  recordPeak(id: number, peak: number): void {
    this.db
      .prepare("UPDATE jobs SET peak = MAX(peak, ?) WHERE id = ?")
      .run(Math.round(peak), id);
  }

  reserve({
    name,
    capacity,
  }: Pick<Worker, "name" | "capacity">): Pick<
    Worker,
    "reserve" | "reserveSource"
  > {
    if (isPlanted("no-gate-reserve"))
      return { reserve: 0, reserveSource: "planted off" };
    const { peak, count } = this.db
      .prepare(
        "SELECT MAX(peak) AS peak, COUNT(*) AS count FROM (SELECT peak FROM jobs WHERE worker = ? AND state = 'done' AND peak > 0 AND json_extract(spec, '$.class') = 'gate' AND json_extract(spec, '$.label') NOT LIKE 'rerun%' ORDER BY id DESC LIMIT 20)",
      )
      .get(name) as { peak: number | null; count: number };
    if (
      peak != null &&
      count >= MEASURED_RUNS &&
      !isPlanted("unmeasured-reserve")
    )
      return {
        reserve: Math.min(capacity, Math.ceil(peak * 1.1)),
        reserveSource: `1.1 × ${peak} MB from ${count} gates`,
      };
    return {
      reserve: isPlanted("no-half-reserve") ? 0 : Math.floor(capacity / 2),
      reserveSource: `half capacity, ${Math.min(count, MEASURED_RUNS)} of ${MEASURED_RUNS} gates measured`,
    };
  }

  saveWorker(worker: Worker): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO workers (name, host, remote, cpus, dims, toolchain, devices, quarantined, slots, capacity, level, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
        worker.level,
        worker.seen,
      );
  }

  assign(id: number, worker: string, now: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'running', worker = ?, attempt = attempt + 1, started = ?, uploaded = 0 WHERE id = ?",
      )
      .run(worker, now, id);
  }

  requeue(id: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'queued', worker = NULL, started = NULL WHERE id = ?",
      )
      .run(id);
  }

  stopping(id: number): void {
    this.db.prepare("UPDATE jobs SET state = 'stopping' WHERE id = ?").run(id);
  }

  finish(id: number, exit: number, now: number): void {
    this.db
      .prepare(
        "UPDATE jobs SET state = 'done', exit = ?, ended = ? WHERE id = ?",
      )
      .run(exit, now, id);
  }
}

export function rank(job: Job, now: number): [number, number] {
  if (isPlanted("priority")) return [0, job.submitted];
  const isAged = now - job.submitted > AGING;
  return [isAged ? 0 : CLASSES.indexOf(job.class), job.submitted];
}

export function byRank(now: number): (left: Job, right: Job) => number {
  return (left, right) => {
    const [a, b] = [rank(left, now), rank(right, now)];
    return a[0] - b[0] || a[1] - b[1] || left.id - right.id;
  };
}

export function isOnline(worker: Worker, now: number): boolean {
  return now - worker.seen <= WORKER_TTL;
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

export function hasDims(job: Job, worker: Worker): boolean {
  if (job.staged != null && !job.staged.includes(worker.host)) return false;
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

function minutes(since: number, now: number): string {
  const total = Math.round((now - since) / 1000 / scale);
  return total < 120 ? `${total} s` : `${Math.round(total / 60)} min`;
}

export function describe(job: Job, now: number): string {
  return `job ${job.id} (${job.class} ${job.label}, ${job.state} ${minutes(job.started ?? job.submitted, now)})`;
}

function checkoutHolder(job: Job, running: Array<Job>): Job | undefined {
  if (job.checkout == null) return undefined;
  return running.find((other) => other.checkout === job.checkout);
}

function memoryBlocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  isGateFree: boolean,
  now: number,
): string | null {
  const name = worker.host;
  const isShared = job.class === "gate" && worker.reserve > 0;
  let held = 0;
  for (const other of running)
    held +=
      isShared && other.class === "gate"
        ? Math.min(other.memory, worker.reserve)
        : other.memory;
  const isReserved = job.class !== "gate" && isGateFree;
  const limit = isReserved ? worker.capacity - worker.reserve : worker.capacity;
  const reservation =
    isReserved && worker.reserve > 0
      ? `, outside the gate's ${worker.reserve} MB reservation,`
      : "";
  const needed =
    job.class === "gate" && worker.reserve > 0
      ? Math.min(job.memory, worker.reserve)
      : job.memory;
  if (
    held === 0 &&
    isReserved &&
    job.memory > limit &&
    job.limit > OVERSIZED_LIMIT &&
    !isPlanted("oversized")
  )
    return `${name}: ${job.memory} MB is more than the ${limit} MB outside the gate's ${worker.reserve} MB reservation, and a job that large may run alone only with a run limit of at most ${OVERSIZED_LIMIT} s, so a gate never waits longer than that for it; declare less memory or a shorter limit`;
  if (held > 0 && held + needed > limit)
    return `${name}: ${needed} MB doesn't fit beside ${held} of ${limit} MB${reservation} held by ${running.map((other) => `${describe(other, now)} with ${other.memory} MB`).join(", ")}`;
  return null;
}

export function blocker(
  job: Job,
  worker: Worker,
  running: Array<Job>,
  now: number,
): string | null {
  const name = worker.host;
  if (running.length >= worker.slots)
    return `${name}: all ${worker.slots} slots are taken by ${running.map((other) => describe(other, now)).join(", ")}`;
  const device = deviceBlocker(job, worker, running, now);
  if (device != null) return device;
  if (worker.level < MINIMUM_LEVEL)
    return `${name}: its memory level is ${worker.level}, below ${MINIMUM_LEVEL}`;
  const gate = running.find((other) => other.class === "gate");
  const beside = running.find((other) => other.class !== "gate");
  const isBesideAllowed =
    job.class === "fast" && beside == null && !isPlanted("no-reserve");
  if (!isBesideAllowed && gate != null && job.class !== "gate")
    return `${name}: a gate runs there, ${describe(gate, now)}, and only one agent fast part runs beside a gate`;
  return memoryBlocker(job, worker, running, gate == null, now);
}

export function pick(
  queued: Array<Job>,
  worker: Worker,
  running: Array<Job>,
  now: number,
): Job | null {
  const ordered = queued.toSorted(byRank(now));
  for (const job of ordered) {
    if (
      !canRun(job, worker) ||
      checkoutHolder(job, running) != null ||
      deviceBlocker(job, worker, running, now) != null
    )
      continue;
    return blocker(job, worker, running, now) == null ? job : null;
  }
  return null;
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
    const ahead = live
      .filter(
        (other) =>
          other.state === "queued" &&
          other.id !== job.id &&
          canRun(other, worker) &&
          checkoutHolder(other, running) == null &&
          deviceBlocker(other, worker, running, now) == null &&
          byRank(now)(other, job) < 0,
      )
      .toSorted(byRank(now))[0];
    reasons.push(
      blocker(job, worker, running, now) ??
        (ahead == null
          ? `${worker.host}: about to start`
          : `${worker.host}: queued behind ${describe(ahead, now)}`),
    );
  }
  return reasons.join("; ");
}
