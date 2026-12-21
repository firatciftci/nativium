#!/usr/bin/env node
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import {
  existsSync,
  readFileSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { Offer } from "./devices.ts";
import type {
  Class,
  Disk,
  Dispatched,
  Job,
  Origin,
  Reported,
  Reservation,
  Spec,
  Worker,
} from "./ledger.ts";
import {
  admitted,
  attemptKey,
  BATCH,
  besideOn,
  blocker,
  canRun,
  checkoutFor,
  CLASSES,
  creditGate,
  decide,
  describe,
  explain,
  fastKnee,
  fitOfPart,
  hasDims,
  heldAttempts,
  isOnline,
  isPastWait,
  isProtected,
  keepOutgrown,
  keptClamp,
  keptRefusal,
  Ledger,
  minutes,
  newReservation,
  reclaimTarget,
  regrantOf,
  renewReservation,
  toolchainMismatch,
} from "./ledger.ts";
import { LIMIT_CEILINGS, RUN_LIMITS } from "./limits.ts";
import {
  CANCELED,
  CLIENT_TTL,
  digestOf,
  FENCE_BOUND,
  GATE_CREDENTIAL,
  HEARTBEAT,
  INFRASTRUCTURE,
  isPlanted,
  logLine,
  REPORT_EVERY,
  scale,
  seconds,
  settings,
  strictArgs,
  TAIL,
  usageExit,
  WORKER_TTL,
} from "./shared.ts";

type Poll = {
  name: string;
  host: string;
  remote: string;
  cpus: number;
  dims: Record<string, string>;
  toolchain: Record<string, string>;
  devices?: Record<string, Offer>;
  quarantined?: Record<string, string>;
  parts?: Array<Record<string, number>>;
  optional?: Array<string>;
  floor?: number;
  slots: number;
  capacity: number;
  level: number;
  disk?: Disk;
  reclaimed?: Array<{ checkout: string; size: number; at: number }>;
  measured?: Array<{ id: number; disk: number }>;
  running: Array<Reported & { peak?: number; live?: number; limit?: number }>;
  stopping?: Array<Reported>;
  accepting: boolean;
  ready?: boolean;
};

function isFenced(job: Job, now: number): boolean {
  return (
    job.fence != null &&
    now - job.fence.since < FENCE_BOUND &&
    !isPlanted("retry-before-fence")
  );
}
type Orders = { stop: Array<{ id: number; attempt: number }>; run: Array<Job> };
type Reclaim = { target: number; held: Array<string> } | null;

const { values } =
  strictArgs(
    {
      options: {
        state: { type: "string" },
        port: { type: "string", default: "0" },
        host: { type: "string", default: "127.0.0.1" },
        "gate-credential": { type: "string", default: GATE_CREDENTIAL },
        "trust-classes": { type: "boolean", default: false },
        "split-flag": {
          type: "string",
          default: path.join(os.homedir(), ".config", "nativium", "muktedir"),
        },
      },
    },
    "node scripts/scheduler/coordinator.ts",
  ) ?? process.exit(usageExit());
const state = values.state ?? "";
if (state === "") throw new Error("coordinator: --state is required");
const { token } = settings();
const gateCredential = existsSync(values["gate-credential"])
  ? readFileSync(values["gate-credential"], "utf8").trim()
  : null;
const changed = new EventTarget();
const nextReport = new Map<number, number>();
const polls = new Map<string, { isSuperseded: boolean }>();
const LOG_WAIT = seconds(20);
const CHUNK = 1024 * 1024;

const booted = performance.now();
const drainFile = path.join(state, "draining");
const admission: { deployer: number | null } = {
  deployer:
    existsSync(drainFile) && !isPlanted("drain-in-memory")
      ? Number(
          (JSON.parse(readFileSync(drainFile, "utf8")) as { pid?: number })
            .pid ?? 0,
        )
      : null,
};

function isDraining(): boolean {
  const { deployer } = admission;
  if (deployer == null) return false;
  if (isPlanted("stale-drain") || isAlive(deployer)) return true;
  setDrain(null);
  logLine(
    `scheduler: the deploy (pid ${deployer}) that drained the scheduler is gone, so it admits jobs again`,
  );
  return false;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

const clientSeen = new Map<number, number>();
const workerSeen = new Map<number, number>();
const queuedAt = new Map<number, number>();
const polled = new Set<string>();
const starting = new Set<string>();
const WAITS: Record<Class, number> = {
  gate: 1800,
  fast: 1800,
  device: 3600,
  background: 14_400,
};
const BATCH_LIMIT = 7200;
const headSeen = new Map<number, number>();
const lapsed = new Set<number>();
const health: { fault: string | null } = { fault: null };

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function diskFault(error: unknown): string {
  let free = "an unknown amount";
  let dir = state;
  while (!existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try {
    const { bavail, bsize } = statfsSync(dir);
    free = `${((bavail * bsize) / 1024 / 1024).toFixed(1)} MB`;
  } catch {}
  return `infrastructure failure: the scheduler's ledger in ${state} can't be written (${reason(error)}), and its disk has ${free} free; free space there (df -h ${state}), then rerun`;
}

function isDiskError(error: unknown): boolean {
  const code = (error as { errcode?: unknown }).errcode;
  return typeof code === "number" && [10, 13, 14].includes(code % 256);
}

function fail(error: unknown): string | null {
  if (!isDiskError(error)) return null;
  const message = diskFault(error);
  if (health.fault == null) logLine(`scheduler: ${message}`);
  if (!isPlanted("ledger-fault")) health.fault = message;
  return message;
}

function open(): Ledger {
  const opened = new Ledger(state);
  opened.splitFlag = values["split-flag"];
  try {
    opened.prune(Date.now() - 7 * 86_400_000);
  } catch (error) {
    if (fail(error) == null) throw error;
  }
  if (isPlanted("ledger-full")) {
    const { page_count: pages } = opened.db
      .prepare("PRAGMA page_count")
      .get() as { page_count: number };
    opened.db.exec(`PRAGMA max_page_count = ${pages}`);
  }
  return opened;
}

const startup = { refusal: null as string | null, isServing: false };

const server = createServer((request, response) => {
  if (startup.isServing) {
    if (isResetPlanted(request)) {
      request.socket.destroy();
      return;
    }
    void handle(request, response);
    return;
  }
  response.writeHead(507, { "content-type": "application/json" });
  response.end(
    JSON.stringify({
      error: startup.refusal ?? "the scheduler coordinator is starting",
    }),
  );
});
server.requestTimeout = 0;
server.keepAliveTimeout = isPlanted("short-keep-alive") ? 5000 : 65_000;
server.headersTimeout = server.keepAliveTimeout + 1000;

const planted = { resets: 0 };

function isResetPlanted(request: IncomingMessage): boolean {
  if (
    !isPlanted("reset-in-drain") ||
    !isDraining() ||
    !(request.url ?? "").startsWith("/status") ||
    planted.resets >= 2
  )
    return false;
  planted.resets += 1;
  return true;
}

function listen(note: string): void {
  server.listen(Number(values.port), values.host, () => {
    const { port } = server.address() as AddressInfo;
    logLine(`scheduler coordinator listening on ${values.host}:${port}${note}`);
  });
}

function grabPort(): void {
  if (!isPlanted("grab-port-in-gap")) return;
  const grabber = createNetServer();
  grabber.on("error", () => {});
  grabber.listen(Number(values.port), values.host);
}

async function reopen(): Promise<Ledger> {
  const opened = open();
  if (isPlanted("standby-closes")) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  grabPort();
  return opened;
}

async function openOrWait(): Promise<Ledger> {
  try {
    return open();
  } catch (error) {
    if (isPlanted("ledger-crash")) throw error;
    startup.refusal = diskFault(error);
    logLine(`scheduler: ${startup.refusal}`);
    listen(", refusing work until its ledger opens");
    for (;;) {
      await changeOrTimeout(seconds(5));
      try {
        return await reopen();
      } catch {}
    }
  }
}

const ledger = await openOrWait();

type Waiting = Reservation & {
  at: number;
  warned: boolean;
  holders: Map<number, { text: string; held: number }>;
};

const waits = new Map<number, Waiting>();

function waitingOf(id: number, now: number): Waiting {
  const found = waits.get(id);
  if (found != null) return found;
  const created = {
    ...newReservation(),
    at: now,
    warned: false,
    holders: new Map(),
  };
  waits.set(id, created);
  return created;
}

function boundOf(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): ReturnType<typeof renewReservation> {
  return renewReservation(waitingOf(job.id, now), job, workers, live, now);
}

function setDrain(deployer: number | null): void {
  admission.deployer = deployer;
  if (deployer == null) rmSync(drainFile, { force: true });
  else writeFileSync(drainFile, JSON.stringify({ pid: deployer }));
}

function startClock(id: number): void {
  queuedAt.set(id, performance.now());
  waits.delete(id);
}

const TICK = Math.max(20, seconds(1));
const clock = { ticked: performance.now(), drained: 0 };
const stalls: Array<{ start: number; end: number }> = [];
const slowest = { what: "", ms: 0 };

function timed<T>(what: string, run: () => T): T {
  const started = performance.now();
  try {
    return run();
  } finally {
    const ms = performance.now() - started;
    if (ms > slowest.ms) Object.assign(slowest, { what, ms });
  }
}

function sinceAlive(seen: Map<number, number>, id: number): number {
  return served(sinceSeen(seen, id));
}

function noteStall(ticked: number): void {
  const stalled = ticked - clock.ticked - TICK;
  if (isPlanted("drain-extends-wait") && isDraining())
    clock.drained += ticked - clock.ticked;
  if (stalled > TICK && !isPlanted("no-pause-grace"))
    stalls.push({ start: clock.ticked + TICK, end: ticked });
  if (stalled >= seconds(2))
    logLine(
      `scheduler: problem: the coordinator's loop stalled ${(stalled / 1000 / scale).toFixed(1)} s; its slowest step before that was ${slowest.what === "" ? "none it times, so the stall came from outside its own work" : `${slowest.what} (${Math.round(slowest.ms)} ms)`}`,
    );
  Object.assign(slowest, { what: "", ms: 0 });
  clock.ticked = ticked;
  while ((stalls[0]?.end ?? ticked) < ticked - 2 * WORKER_TTL) stalls.shift();
}

function served(elapsed: number): number {
  const now = performance.now();
  const since = now - elapsed;
  const isOpen =
    now - clock.ticked > TICK &&
    !isPlanted("no-tick-gap") &&
    !isPlanted("no-pause-grace");
  let stalled = 0;
  const paused = isOpen
    ? [...stalls, { start: clock.ticked, end: now }]
    : stalls;
  for (const { start, end } of paused)
    stalled += Math.max(0, Math.min(end, now) - Math.max(start, since));
  return elapsed - stalled;
}

function sinceSeen(seen: Map<number, number>, id: number): number {
  const fallback = isPlanted("no-grace") ? -Infinity : booted;
  return performance.now() - (seen.get(id) ?? fallback);
}

function isReconciled(): boolean {
  if (performance.now() - booted > WORKER_TTL) return true;
  return ledger
    .live()
    .every(
      (job) =>
        job.state === "queued" || job.worker == null || polled.has(job.worker),
    );
}

function signal(): void {
  changed.dispatchEvent(new Event("change"));
}

function counted(ms: number): number {
  return Math.round(ms / 1000 / scale);
}

function note(id: number, text: string): void {
  const last = ledger.lastByte(id);
  const gap = last == null || last === 10 ? "" : "\n";
  ledger.append(id, Buffer.from(`${gap}scheduler: ${text}\n`), false);
  signal();
}

function workerOf(job: Job): Worker | undefined {
  return ledger.workers().find(({ name }) => name === job.worker);
}

function hint(worker: Worker | undefined): string {
  const host = worker?.host ?? "the host";
  const check =
    worker?.dims.os === "darwin"
      ? `ssh ${host} launchctl print gui/$(id -u)/dev.nativium.worker`
      : `ssh ${host} systemctl --user status nativium-worker`;
  return `check that ${host} is up and its worker runs (${check})`;
}

function batchResults(id: number): Map<string, { exit: number; text: string }> {
  const results = new Map<string, { exit: number; text: string }>();
  const log = Buffer.from(ledger.read(id, 0, 64 * CHUNK)).toString();
  for (const match of log.matchAll(/^gate result (\S+) (\d+) (.*)$/gm))
    results.set(match[1] ?? "", {
      exit: Number(match[2]),
      text: match[3] ?? "",
    });
  return results;
}

function finish(job: Job, exit: number, text?: string): void {
  if (text != null) note(job.id, text);
  if (job.preempted != null)
    note(
      job.id,
      `preempted once by job ${job.preempted}, losing ${job.lost ?? 0} s of work`,
    );
  ledger.finish(job.id, exit, Date.now());
  if (job.label === BATCH) ledger.settleBatch(job.id, batchResults(job.id));
  lapsed.delete(job.id);
  nextReport.delete(job.id);
  clientSeen.delete(job.id);
  workerSeen.delete(job.id);
  queuedAt.delete(job.id);
  waits.delete(job.id);
  signal();
}

function lose(job: Job, reason: string): void {
  const worker = workerOf(job);
  const where = `${describe(job, Date.now())} on ${worker?.host ?? job.worker}`;
  if (job.state === "stopping") {
    finish(
      job,
      lapsed.has(job.id) ? INFRASTRUCTURE : 143,
      `${where} stopped: ${reason}`,
    );
    return;
  }
  if (
    job.attempt - (job.preempted == null ? 0 : 1) >=
      (isPlanted("retry-twice") ? 3 : 2) ||
    job.label === BATCH
  ) {
    finish(
      job,
      INFRASTRUCTURE,
      `infrastructure failure: ${where}: ${reason}, on both attempts; ${hint(worker)}, then rerun`,
    );
    return;
  }
  note(
    job.id,
    `infrastructure failure: ${where}, attempt ${job.attempt}: ${reason}; retrying once`,
  );
  ledger.requeue(
    job.id,
    job.worker == null
      ? null
      : { worker: job.worker, attempt: job.attempt, since: Date.now() },
  );
  startClock(job.id);
  nextReport.delete(job.id);
  signal();
}

function unfence(
  worker: string,
  listed: Map<number, number>,
  stopping: Array<{ id: number; attempt: number }>,
): void {
  for (const job of ledger.live()) {
    const { fence } = job;
    if (
      fence?.worker !== worker ||
      listed.get(job.id) === fence.attempt ||
      stopping.some(
        ({ id, attempt }) => id === job.id && attempt === fence.attempt,
      )
    )
      continue;
    confirmStopped(job.id, fence);
    signal();
  }
}

function confirmStopped(
  id: number,
  { worker, attempt }: { worker: string; attempt: number },
): void {
  ledger.unfence(id);
  note(
    id,
    `${worker} confirmed attempt ${attempt} stopped, so the retry may start`,
  );
}

function cancel(job: Job, reason: string): void {
  if (job.state === "queued") finish(job, 143, `canceled: ${reason}`);
  else if (job.state === "running") {
    note(job.id, `stopping: ${reason}`);
    ledger.stopping(job.id);
    signal();
  }
}

function review(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): void {
  const online = workers.filter(
    (worker) => isOnline(worker, now) && hasDims(job, worker),
  );
  const mismatches = online.map((worker) => toolchainMismatch(job, worker));
  if (online.length > 0 && mismatches.every((mismatch) => mismatch != null)) {
    finish(
      job,
      INFRASTRUCTURE,
      `infrastructure failure: ${describe(job, now)} needs a toolchain no online worker has: ${mismatches.join("; ")}; update the host, or the toolchain the job declares, then rerun`,
    );
    return;
  }
  const waited = sinceSeen(queuedAt, job.id);
  credit(job, workers, live, now);
  const reserved = boundOf(job, workers, live, now);
  if (isPastWait(job, now - clock.drained)) {
    finish(
      job,
      INFRASTRUCTURE,
      `infrastructure failure: ${describe(job, now)} waited ${job.wait} s without starting: ${why(job, workers, live, now)}${heldBy(job.id)}; rerun later, or stop what holds it`,
    );
    return;
  }
  const waiting = waitingOf(job.id, now);
  if (reserved != null && now > reserved.until && !waiting.warned) {
    waiting.warned = true;
    logLine(
      `scheduler: problem: ${describe(job, now)} passed its reserved bound, ${new Date(reserved.until).toISOString()}, without starting: ${why(job, workers, live, now)}`,
    );
  }
  if (waited < (nextReport.get(job.id) ?? REPORT_EVERY / 6)) return;
  nextReport.set(job.id, waited + REPORT_EVERY);
  note(job.id, `waiting ${counted(waited)} s: ${why(job, workers, live, now)}`);
}

function credit(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): void {
  const waiting = waitingOf(job.id, now);
  const elapsed = now - waiting.at;
  waiting.at = now;
  for (const worker of workers) {
    if (!isOnline(worker, now) || !canRun(job, worker)) continue;
    const running = live.filter(
      (other) => other.worker === worker.name && other.state !== "queued",
    );
    if (blocker(job, worker, running, now) == null) continue;
    for (const other of running) {
      const holder = waiting.holders.get(other.id) ?? {
        text: `job ${other.id} (${other.class} ${other.label})`,
        held: 0,
      };
      holder.held += elapsed;
      waiting.holders.set(other.id, holder);
    }
  }
  creditGate(waiting, job, workers, live, now, elapsed);
}

function heldBy(id: number): string {
  const holders = [...(waits.get(id)?.holders.values() ?? [])]
    .toSorted((left, right) => right.held - left.held)
    .slice(0, 5);
  return holders.length === 0
    ? ""
    : `; held by ${holders.map(({ text, held }) => `${text} for ${counted(held)} s`).join(", ")}`;
}

function lapse(job: Job, now: number): void {
  const away = counted(sinceSeen(clientSeen, job.id));
  if (isPlanted("lapse-exit")) {
    cancel(job, `its client's heartbeat lapsed for ${away} s`);
    return;
  }
  lapsed.add(job.id);
  const text = `infrastructure failure: ${describe(job, now)}: its client's link to the coordinator was lost for ${away} s, longer than the ${counted(CLIENT_TTL)} s a job waits for its client, so the job ${job.state === "queued" ? "was canceled" : "is stopping"}; check the client's network to the coordinator, then rerun`;
  if (job.state === "queued") finish(job, INFRASTRUCTURE, text);
  else {
    note(job.id, text);
    ledger.stopping(job.id);
    signal();
  }
}

function queueGates(live: Array<Job>, now: number): void {
  for (const head of ledger.heads())
    if (head.state === "queued" && sinceAlive(headSeen, head.id) > CLIENT_TTL)
      ledger.dropHead(
        head.id,
        `infrastructure failure: ${head.head}'s client lost its link to the coordinator for longer than ${counted(CLIENT_TTL)} s, so it left the gate queue; queue it again`,
      );
  const isRunning = live.some(
    ({ label, state }) => label === BATCH && state !== "done",
  );
  if (isRunning && !isPlanted("two-batches")) return;
  const id = ledger.takeBatch(now, BATCH_LIMIT);
  if (id == null) return;
  clientSeen.set(id, performance.now());
  startClock(id);
  signal();
}

const tickPause = { isDone: false };

function pauseInTick(): void {
  if (
    !isPlanted("pause-in-tick") ||
    tickPause.isDone ||
    ledger.live().every(({ state }) => state !== "running")
  )
    return;
  tickPause.isDone = true;
  Atomics.wait(
    new Int32Array(new SharedArrayBuffer(4)),
    0,
    0,
    WORKER_TTL + seconds(20),
  );
}

function tick(): void {
  const now = Date.now();
  const ticked = performance.now();
  noteStall(ticked);
  pauseInTick();
  const workers = ledger.workers();
  queueGates(ledger.live(), now);
  const live = ledger.live();
  const inUse = occupied(workers, now);
  for (const job of live) {
    const isDriving =
      job.label === BATCH &&
      job.state !== "queued" &&
      !isPlanted("batch-lapses");
    const isLapsed =
      !isDriving &&
      !isPlanted("client-lease") &&
      sinceAlive(clientSeen, job.id) > CLIENT_TTL;
    if (isLapsed && job.state !== "stopping") lapse(job, now);
    else if (job.state === "queued") review(job, workers, inUse, now);
    else if (
      !isPlanted("worker-lease") &&
      sinceAlive(workerSeen, job.id) > WORKER_TTL
    )
      lose(
        job,
        `the worker's lease expired (no heartbeat for ${counted(WORKER_TTL)} s)`,
      );
  }
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const isRaw = body instanceof Uint8Array;
  response.writeHead(status, {
    "content-type": isRaw ? "application/octet-stream" : "application/json",
    ...headers,
  });
  response.end(isRaw ? body : JSON.stringify(body));
}

async function read(request: IncomingMessage): Promise<Buffer> {
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function changeOrTimeout(ms: number): Promise<void> {
  const stop = new AbortController();
  const timer = setTimeout(() => {
    stop.abort();
  }, ms);
  try {
    await once(changed, "change", { signal: stop.signal });
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
}

function originOf(origin: unknown): Origin | null {
  if (origin == null || typeof origin !== "object" || isPlanted("no-origin"))
    return null;
  const { host, user, pid, agent } = origin as Partial<
    Record<keyof Origin, unknown>
  >;
  return typeof host === "string" &&
    typeof user === "string" &&
    Number.isSafeInteger(pid)
    ? {
        host,
        user,
        pid: Number(pid),
        agent: typeof agent === "string" && agent !== "" ? agent : null,
      }
    : null;
}

function checkFastClaim(
  klass: Class,
  command: Array<string>,
  isTrusted: boolean,
): void {
  if (
    klass === "fast" &&
    !isTrusted &&
    command.join(" ") !== "pnpm fast" &&
    !values["trust-classes"] &&
    !isPlanted("fast-by-claim")
  )
    throw new RangeError(
      "only pnpm fast's own parts run in the fast class (node scripts/scheduler/cli.ts fast mac|linux|full); run this job with --class background, or with --device for a device job",
    );
}

function limitCeiling(klass: Spec["class"]): number {
  return isPlanted("device-default-ceiling")
    ? RUN_LIMITS[klass]
    : LIMIT_CEILINGS[klass];
}

function validSpec(body: Partial<Spec>, isTrusted: boolean): Spec {
  const { command, devices = [] } = body;
  if (!CLASSES.includes(body.class!))
    throw new TypeError(`class must be one of ${CLASSES.join(", ")}`);
  if (!Array.isArray(command) || command.length === 0)
    throw new TypeError("command must be a nonempty array");
  const klass = body.class!;
  checkFastClaim(klass, command, isTrusted);
  const limit = Number(body.limit ?? RUN_LIMITS[klass]);
  const wait = Number(body.wait ?? WAITS[klass]);
  for (const [name, value, ceiling] of [
    ["run limit", limit, limitCeiling(klass)],
    ["wait", wait, WAITS[klass]],
  ] as const)
    if (
      !isPlanted("no-ceiling") &&
      (Number.isNaN(value) || value <= 0 || value > ceiling)
    )
      throw new RangeError(
        `a ${klass} job's ${name} is at most ${ceiling} s, and this one asked for ${value} s; ask for ${ceiling} s or less`,
      );
  if (!Array.isArray(devices))
    throw new TypeError("devices must be an array of device names");
  const { workers = null } = body;
  if (workers != null && (!Number.isSafeInteger(workers) || workers < 1))
    throw new RangeError(
      `workers is the number of workers a job plans to run, a positive integer, and this one asked for ${JSON.stringify(workers)}`,
    );
  const label = (body.label ?? command.join(" ")).slice(0, 80);
  const checkout = body.checkout ?? null;
  if (
    checkout != null &&
    !isPlanted("any-checkout") &&
    !/^[\w-][\w.-]*$/.test(checkout)
  )
    throw new RangeError(
      `a checkout is a folder name inside the worker's checkouts root, made of letters, digits, '.', '_', and '-', not starting with '.', and ${JSON.stringify(checkout)} isn't one`,
    );
  return {
    label,
    class:
      klass === "gate" && label.endsWith(" plan") && !isPlanted("plan-as-gate")
        ? "fast"
        : klass,
    dims: body.dims ?? {},
    devices: devices.map(String),
    checkout,
    commit: body.commit ?? null,
    tree: body.tree ?? null,
    staged: body.staged ?? null,
    toolchain: body.toolchain ?? {},
    pins: body.pins ?? {},
    canary: body.canary === true,
    ...(typeof body.token === "string" && { token: body.token.slice(0, 64) }),
    limit,
    memory: Number(body.memory ?? 0),
    workers,
    command: command.map(String),
    env: body.env ?? {},
    nice: Number(body.nice ?? 0),
    wait,
    origin: originOf(body.origin),
    fitted: false,
    skipped: Array.isArray(body.skipped) ? body.skipped.map(String) : [],
  };
}

function stale(worker: Worker, listed: Map<number, number>): Orders["stop"] {
  const stop: Orders["stop"] = [];
  for (const [id, attempt] of listed) {
    const job = ledger.job(id);
    if (
      job?.worker !== worker.name ||
      job.attempt !== attempt ||
      job.state !== "running"
    )
      stop.push({ id, attempt });
  }
  return stop;
}

const preemptedAt = new Map<string, number>();
const preemptedFor = new Map<number, number>();
const protectedFor = new Map<number, number>();
const reports = new Map<string, Array<Reported>>();

function occupied(workers: Array<Worker>, now: number): Array<Job> {
  return [
    ...ledger.live().filter((job) => !isFenced(job, now)),
    ...heldAttempts(workers, reports, preemptedAt, (id) => ledger.job(id), now),
  ];
}

function released(): void {
  const reported = new Set(
    [...reports.values()].flat().map((attempt) => attemptKey(attempt)),
  );
  for (const key of preemptedAt.keys())
    if (!reported.has(key)) preemptedAt.delete(key);
}

function gone(id: number, worker: string, attempt: number): void {
  const left = (reports.get(worker) ?? []).filter(
    (reported) => reported.id !== id || reported.attempt !== attempt,
  );
  reports.set(worker, left);
  released();
  const fence = ledger.job(id)?.fence;
  if (fence?.worker === worker && fence.attempt === attempt)
    confirmStopped(id, fence);
  signal();
}

function preempted(
  by: Job,
  worker: Worker,
  victims: Array<Job>,
  left: Array<Job>,
  now: number,
): void {
  for (const job of victims) {
    const lost = Math.round((now - (job.started ?? now)) / seconds(1));
    ledger.preempt(job.id, by.id, lost);
    preemptedAt.set(attemptKey(job), now);
    reports.set(worker.name, [
      ...(reports.get(worker.name) ?? []),
      { id: job.id, attempt: job.attempt, memory: job.granted ?? job.memory },
    ]);
    if (!preemptedFor.has(by.id)) preemptedFor.set(by.id, now);
    note(
      job.id,
      by.class === "gate"
        ? `preempted by gate job ${by.id} (${by.label}) on ${worker.host} after ${lost} s: requeued, and it won't borrow the gate's reservation again`
        : `preempted on ${worker.host} after ${lost} s for job ${by.id} (${by.class} ${by.label}), which has waited past half its ${by.wait} s wait and needs the room it held: requeued`,
    );
    startClock(job.id);
    nextReport.delete(job.id);
  }
  if (
    !protectedFor.has(by.id) &&
    blocker(by, worker, left, now) != null &&
    left.some((job) => job.class !== "gate" && isProtected(job, now))
  )
    protectedFor.set(by.id, now);
}

function waitSplit(job: Job, now: number): string {
  const waited = protectedFor.get(job.id);
  protectedFor.delete(job.id);
  const protection =
    waited == null
      ? ""
      : `, waited for a protected job, ${Math.round((now - waited) / seconds(1))} s`;
  const since = preemptedFor.get(job.id);
  if (since == null) return protection;
  preemptedFor.delete(job.id);
  return `, after ${Math.round((since - job.submitted) / seconds(1))} s in the queue and ${Math.round((now - since) / seconds(1))} s for preempted jobs to release their memory${protection}`;
}

function dispatch(worker: Worker, isAccepting: boolean): Array<Dispatched> {
  if (!isAccepting && isPlanted("preempt-needs-free-slot")) return [];
  const now = Date.now();
  const inUse = occupied([worker], now);
  if (inUse.some(({ isHeld }) => isHeld) && isPlanted("held-stops-host"))
    return [];
  const {
    gate,
    victims,
    choice,
    running,
    job,
    host,
    memory,
    given,
    passed,
    reserved,
  } = decide(worker, inUse, now, { isDrained: isDraining() });
  if (gate != null && reserved == null && choice != null && victims.length > 0)
    note(
      gate.id,
      `preempting ${victims.map(({ id }) => `job ${id}`).join(", ")} on ${host.host} for the ${choice.needed} MB the agents hold past the room outside the reservation: ${Math.round(choice.lost / seconds(1))} s of their work lost, against ${Math.round(choice.classLost / seconds(1))} s for the class-order choice`,
    );
  const preemptor = reserved ?? gate;
  if (preemptor != null)
    preempted(
      preemptor,
      host,
      victims,
      running.filter(({ id }) => victims.every((victim) => victim.id !== id)),
      now,
    );
  if (job == null || !isAccepting || !isReconciled()) return [];
  const under = admitted(job, host) - memory;
  const checkout = checkoutFor(job, running);
  ledger.assign(job.id, worker.name, now, memory, given, checkout);
  if (checkout !== job.checkout)
    note(
      job.id,
      `checkout ${job.checkout} is in use on ${worker.host}, so it runs in checkout ${checkout} there`,
    );
  waits.delete(job.id);
  for (const held of passed) {
    ledger.restartBound(held.id, now);
    startClock(held.id);
    note(
      held.id,
      `gate job ${job.id} (${job.label}) took ${worker.host} ahead of it, as a gate may, so its wait restarts now`,
    );
  }
  workerSeen.set(job.id, performance.now());
  nextReport.delete(job.id);
  const assigned = ledger.job(job.id);
  if (assigned == null) return [];
  note(
    job.id,
    `started on ${worker.host} (attempt ${assigned.attempt}, ${memory} MB${under > 0 ? `, started ${under} MB under its estimate ${memory < fastKnee(job, host) ? "beside fast jobs" : "at its makespan knee"}` : ""}${given == null ? "" : `, ${given} workers`}${waitSplit(job, now)})`,
  );
  return [{ ...assigned, memory, fit: fitOfPart(host, job) }];
}

function renew(worker: Worker, listed: Map<number, number>): void {
  for (const job of ledger.live()) {
    if (job.worker !== worker.name || job.state === "queued") continue;
    if (listed.get(job.id) === job.attempt)
      workerSeen.set(job.id, performance.now());
    else
      lose(
        job,
        `the worker on ${worker.host} doesn't run it (the dispatch was lost, or the worker restarted without it)`,
      );
  }
}

function reclaimOf(worker: Worker): Reclaim {
  const target = reclaimTarget(worker);
  if (target == null) return null;
  const held = new Set<string>();
  for (const job of [...ledger.live(), ...occupied([worker], Date.now())])
    if (job.checkout != null && !isPlanted("reclaim-held"))
      held.add(job.checkout);
  return { target, held: [...held] };
}

const configs = new Map<string, string>();

function claimPoll(name: string): { isSuperseded: boolean } {
  const previous = polls.get(name);
  if (previous != null) previous.isSuperseded = true;
  const current = { isSuperseded: false };
  polls.set(name, current);
  signal();
  return current;
}

const clamps = new Map<string, string | null>();

function noteClamp(worker: Worker): void {
  const clamp = keptClamp(worker);
  if (clamp != null && clamps.get(worker.name) !== clamp)
    logLine(
      `scheduler: problem: ${clamp}; its fast jobs' memory samples outgrow the host, so fix the fit that set the floor`,
    );
  clamps.set(worker.name, clamp);
}

function refusalOf(worker: Worker): string | null {
  const config = JSON.stringify([
    worker.capacity,
    worker.slots,
    worker.devices,
    worker.parts,
    worker.optional,
    worker.floor,
  ]);
  if (configs.get(worker.name) === config) return null;
  const refusal = keptRefusal(worker);
  if (refusal == null) configs.set(worker.name, config);
  return refusal;
}

function isClosed(response: ServerResponse): boolean {
  return response.destroyed || response.socket?.destroyed !== false;
}

async function answer(
  worker: Worker,
  listed: Map<number, number>,
  {
    current,
    isFirst,
    accepting,
  }: {
    current: { isSuperseded: boolean };
    isFirst: boolean;
    accepting: boolean;
  },
  response: ServerResponse,
): Promise<void> {
  const deadline = worker.seen + HEARTBEAT;
  for (;;) {
    if (isClosed(response) && !isPlanted("dispatch-to-closed-poll")) {
      if (polls.get(worker.name) === current) polls.delete(worker.name);
      return;
    }
    const stop = stale(worker, listed);
    const run = !current.isSuperseded
      ? timed(`dispatch on ${worker.name}`, () => dispatch(worker, accepting))
      : [];
    if (
      isFirst ||
      stop.length > 0 ||
      run.length > 0 ||
      current.isSuperseded ||
      Date.now() >= deadline
    ) {
      if (polls.get(worker.name) === current) polls.delete(worker.name);
      send(response, 200, { stop, run, reclaim: reclaimOf(worker) });
      return;
    }
    await changeOrTimeout(deadline - Date.now());
  }
}

async function poll(body: Poll, response: ServerResponse): Promise<void> {
  const {
    running,
    accepting,
    ready = true,
    devices = {},
    quarantined = {},
    parts = [],
    optional = [],
    floor = 0,
    disk = null,
    reclaimed = [],
    measured = [],
    stopping = [],
    ...fields
  } = body;
  const saved =
    ready || isPlanted("unprobed-registration")
      ? undefined
      : ledger.workers().find(({ name }) => name === fields.name);
  const worker: Worker = {
    ...fields,
    toolchain: saved?.toolchain ?? fields.toolchain,
    devices: saved?.devices ?? devices,
    quarantined: saved?.quarantined ?? quarantined,
    parts,
    optional,
    floor,
    seen: Date.now(),
    lends: true,
    disk,
    ...ledger.reserve({
      ...fields,
      parts,
      optional,
      floor,
      devices: saved?.devices ?? devices,
    }),
    ...ledger.diskOf({ ...fields, disk }),
    cores: ledger.coresOf(fields.name),
    fastIdle: false,
  };
  worker.fastIdle = ledger.isFastIdle(worker);
  const refusal = refusalOf(worker);
  if (refusal != null) {
    send(response, 200, { refused: refusal, stop: [], run: [] });
    return;
  }
  noteClamp(worker);
  const current = claimPoll(body.name);
  ledger.saveWorker(worker);
  ledger.reclaimed(worker.name, reclaimed);
  for (const { id, disk: grew } of measured) ledger.recordDisk(id, grew);
  const isFirst =
    !polled.has(worker.name) || (ready && starting.delete(worker.name));
  if (!ready) starting.add(worker.name);
  polled.add(worker.name);
  const listed = new Map(running.map(({ id, attempt }) => [id, attempt]));
  for (const { id, peak = 0, live, limit } of running) {
    ledger.recordPeak(id, peak, live ?? null);
    if (limit != null && !isPlanted("unreported-limit"))
      ledger.recordLimit(id, limit);
  }
  renew(worker, listed);
  if (!isFirst || !isPlanted("late-report"))
    reports.set(worker.name, [
      ...(isPlanted("held-outlives-report")
        ? (reports.get(worker.name) ?? [])
        : []),
      ...running,
      ...stopping,
    ]);
  released();
  unfence(worker.name, listed, stopping);
  await answer(worker, listed, { current, isFirst, accepting }, response);
}

function hasDiverged(
  id: number,
  size: number,
  offset: number,
  tail: string | null,
): boolean {
  if (tail == null || offset === 0 || isPlanted("follow-ahead")) return false;
  if (offset > size) return true;
  const length = Math.min(TAIL, offset);
  return digestOf(ledger.read(id, offset - length, length)) !== tail;
}

async function follow(
  id: number,
  offset: number,
  tail: string | null,
  response: ServerResponse,
): Promise<void> {
  const deadline = Date.now() + LOG_WAIT;
  for (;;) {
    clientSeen.set(id, performance.now());
    const job = ledger.job(id);
    if (job == null) return;
    const headers: Record<string, string> = {
      "x-size": String(job.size),
      ...(job.token != null && { "x-token": job.token }),
      ...(health.fault != null && { "x-fault": health.fault }),
    };
    if (hasDiverged(id, job.size, offset, tail)) {
      send(response, 200, new Uint8Array(), { ...headers, "x-diverged": "1" });
      return;
    }
    if (offset < job.size) {
      send(response, 200, ledger.read(id, offset, CHUNK), headers);
      return;
    }
    if (job.state === "done" || Date.now() >= deadline) {
      send(
        response,
        200,
        new Uint8Array(),
        job.state === "done"
          ? { ...headers, "x-exit": String(job.exit) }
          : headers,
      );
      return;
    }
    await changeOrTimeout(deadline - Date.now());
  }
}

function why(
  job: Job,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): string {
  if (job.fence != null && isFenced(job, now))
    return `waits until ${job.fence.worker} confirms attempt ${job.fence.attempt}, whose worker's lease lapsed, has stopped there, so the retry never runs beside it (at most until ${new Date(job.fence.since + FENCE_BOUND).toISOString()})`;
  if (isDraining() && (job.canary !== true || isPlanted("canary-drain-reason")))
    return "the scheduler is draining for a deploy, which starts no job until the jobs running now end";
  const reserved = boundOf(job, workers, live, now);
  return reserved == null
    ? explain(job, workers, live, now)
    : `reserved; ${reserved.behind == null ? "starts at the host's next dispatch" : `waits for job ${reserved.behind.id}`}, at most until ${new Date(reserved.until).toISOString()}: ${explain(job, workers, live, now)}`;
}

const STARTED = Date.now();
const RECENT_LOAD = 3_600_000;
const RECENT_PREEMPTIONS = 86_400_000;

function status(response: ServerResponse): void {
  const now = Date.now();
  const workers = ledger.workers();
  const live = ledger.live();
  const inUse = occupied(workers, now);
  send(response, 200, {
    since: STARTED,
    heads: ledger.heads(),
    isDraining: isDraining(),
    workers: workers.map((worker) => ({
      ...worker,
      held: (reports.get(worker.name) ?? [])
        .filter(({ why: held }) => held != null)
        .map(
          ({ why: held, since = now }) =>
            `held for ${minutes(since, now)}: ${held}`,
        ),
      online: isOnline(worker, now),
      clamp: keptClamp(worker),
      loads: ledger.loads(worker.name, now - RECENT_LOAD),
    })),
    jobs: live.map((job) => {
      const worker = workers.find(({ name }) => name === job.worker);
      return {
        ...job,
        grant: worker == null ? null : admitted(job, worker),
        why: job.state === "queued" ? why(job, workers, inUse, now) : null,
      };
    }),
    recent: ledger.recent(10),
    preemptions: ledger.preemptions(now - RECENT_PREEMPTIONS),
    reclaims: ledger.reclaims(now - RECENT_PREEMPTIONS),
  });
}

function output(
  job: Job,
  offset: number,
  body: Buffer,
  response: ServerResponse,
): void {
  if (offset !== job.uploaded) {
    send(response, 409, { uploaded: job.uploaded });
    return;
  }
  ledger.append(job.id, body, true);
  health.fault = null;
  workerSeen.set(job.id, performance.now());
  signal();
  send(response, 200, { uploaded: job.uploaded + body.length });
}

function exited(
  job: Job,
  {
    exit,
    size,
    peak = 0,
    cpu = 0,
    load = null,
    recovered = 0,
    killed = false,
    used = null,
    plan = null,
  }: {
    exit: number;
    size: number;
    peak?: number;
    cpu?: number;
    load?: number | null;
    recovered?: number;
    killed?: boolean;
    used?: number | null;
    plan?: unknown;
  },
  response: ServerResponse,
): void {
  if (size !== job.uploaded) {
    send(response, 409, { uploaded: job.uploaded });
    return;
  }
  ledger.recordPeak(job.id, peak);
  if (killed) ledger.recordKill(job.id);
  ledger.recordEnd(
    job.id,
    cpu,
    load,
    Number.isSafeInteger(used) && Number(used) > 0 ? used : null,
    planned(plan),
  );
  const code =
    job.canceled != null && !isPlanted("cancel-exit")
      ? CANCELED
      : exit !== 0 && lapsed.has(job.id)
        ? INFRASTRUCTURE
        : exit;
  const recoveries = recovered + job.attempt - 1;
  finish(
    job,
    code,
    `peak memory ${Math.round(peak)} MB, ${Math.round(cpu)} CPU seconds${load == null ? "" : `, host load ${load.toFixed(1)} at its end`}, ${recoveries} ${recoveries === 1 ? "recovery" : "recoveries"}`,
  );
  send(response, 200, { exit: code });
}

function planned(plan: unknown): Array<number> | null {
  if (!Array.isArray(plan) || plan.length === 0 || plan.length > 10_000)
    return null;
  const durations: Array<number> = [];
  for (const ms of plan as Array<unknown>) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
    durations.push(Math.round(ms));
  }
  return durations;
}

type Canceler = {
  user?: string;
  host?: string;
  agent?: string | null;
  reason?: string;
};

function canceled(
  job: Job,
  { user, host, agent, reason }: Canceler,
  response: ServerResponse,
): void {
  const { origin } = job;
  const isSubmitter =
    origin != null &&
    origin.user === user &&
    origin.host === host &&
    origin.agent != null &&
    origin.agent === agent;
  if (!isSubmitter && !isPlanted("cancel-anyone")) {
    send(response, 403, {
      error: `job ${job.id} was submitted by ${origin?.agent ?? "an unnamed agent"} as ${origin?.user ?? "?"}@${origin?.host ?? "?"}, and only its submitter may cancel it`,
    });
    return;
  }
  if (job.state === "done") {
    send(response, 409, {
      error: `job ${job.id} already ended with exit ${job.exit}`,
    });
    return;
  }
  const by = `${agent ?? "?"} (${user ?? "?"}@${host ?? "?"})`;
  const why = reason == null || reason === "" ? "no reason given" : reason;
  ledger.recordCancel(job.id, by, why);
  if (isPlanted("cancel-no-stop")) note(job.id, `canceled by ${by}: ${why}`);
  else if (job.state === "queued")
    finish(job, CANCELED, `canceled by ${by} while queued: ${why}`);
  else {
    note(job.id, `canceling: by ${by}: ${why}; stopping it on ${job.worker}`);
    ledger.stopping(job.id);
    signal();
  }
  send(response, 200, { state: job.state });
}

async function jobRoute(
  request: IncomingMessage,
  url: URL,
  body: Buffer,
  response: ServerResponse,
): Promise<void> {
  const parts = url.pathname.split("/", 4);
  const id = parts[2];
  const action = parts[3];
  const job = ledger.job(Number(id));
  if (job == null) {
    send(response, 404, { error: `no job ${id}` });
    return;
  }
  const isCurrent =
    Number(url.searchParams.get("attempt")) === job.attempt &&
    url.searchParams.get("worker") === job.worker &&
    (job.state === "running" || job.state === "stopping");
  const route = `${request.method} ${action}`;
  switch (route) {
    case "GET log": {
      await follow(
        job.id,
        Number(url.searchParams.get("offset") ?? 0),
        url.searchParams.get("tail"),
        response,
      );
      break;
    }
    case "POST client": {
      if (url.searchParams.get("release") === "1")
        cancel(job, "its client stopped");
      else clientSeen.set(job.id, performance.now());
      send(response, 200, { state: job.state });

      break;
    }
    case "POST cancel": {
      canceled(job, JSON.parse(body.toString()) as Canceler, response);
      break;
    }
    case "POST gone": {
      gone(
        job.id,
        url.searchParams.get("worker") ?? "",
        Number(url.searchParams.get("attempt")),
      );
      send(response, 200, {});
      break;
    }
    default: {
      if (route !== "POST output" && route !== "POST exit")
        send(response, 404, { error: "not found" });
      else if (!isCurrent)
        send(response, 410, { error: "not this attempt's job" });
      else if (route === "POST output")
        timed(`output of job ${job.id}`, () =>
          output(job, Number(url.searchParams.get("offset")), body, response),
        );
      else
        timed(`exit of job ${job.id}`, () =>
          exited(
            job,
            JSON.parse(body.toString()) as { exit: number; size: number },
            response,
          ),
        );
    }
  }
}

function doesFitRoom(spec: Spec, isAlone: boolean): boolean {
  if (isAlone || spec.class === "gate" || isPlanted("queue-oversized"))
    return false;
  const now = Date.now();
  const { memory } = spec;
  const workers = ledger
    .workers()
    .filter((worker) => isOnline(worker, now) && hasDims(spec, worker));
  if (workers.length === 0) return false;
  if (isPlanted("refuse-past-reserve")) {
    if (workers.some((worker) => memory <= worker.capacity - worker.reserve))
      return true;
    throw new RangeError(
      `infrastructure failure: this ${spec.class} job asks for ${memory} MB, more than will ever fit outside the gate's reservation`,
    );
  }
  if (workers.every(({ capacity }) => memory > capacity))
    throw new RangeError(
      `infrastructure failure: this ${spec.class} job asks for ${memory} MB, more than any host can ever hold: ${workers.map(({ host, capacity }) => `${host} holds ${capacity} MB`).join(", ")}; ask for at most ${Math.max(...workers.map(({ capacity }) => capacity))} MB (a job reads its budget in NATIVIUM_JOB_MEMORY_MB)`,
    );
  return workers.some((worker) => memory <= worker.capacity - worker.reserve);
}

function submit(
  {
    credential,
    alone,
    ...body
  }: Partial<Spec> & { credential?: string; alone?: boolean },
  response: ServerResponse,
): void {
  const isTrusted = gateCredential != null && credential === gateCredential;
  const spec = validSpec(body, isTrusted);
  const isClaimed =
    spec.class === "gate" && !isPlanted("gate-identity") && !isTrusted;
  if (isClaimed) spec.class = "background";
  spec.canary = spec.canary === true && isTrusted;
  spec.fitted = doesFitRoom(spec, alone === true);
  const id = ledger.submit(spec, Date.now());
  if (alone !== true && spec.class !== "gate" && !spec.fitted)
    note(
      id,
      `job ${id} asks for ${spec.memory} MB, more than the room outside the gate's reservation on every host, so it starts only while no gate needs that reservation, and a gate may preempt it`,
    );
  const queued = ledger.job(id);
  const outgrown =
    queued == null ? null : keepOutgrown(queued, ledger.workers());
  if (outgrown != null) note(id, outgrown);
  health.fault = null;
  clientSeen.set(id, performance.now());
  startClock(id);
  if (isClaimed)
    note(
      id,
      `job ${id} asked for the gate class without the gate's credential, so it runs in the background class`,
    );
  signal();
  send(response, 200, { id });
}

function gateRoute(
  request: IncomingMessage,
  url: URL,
  response: ServerResponse,
): void {
  const id = Number(url.pathname.split("/", 3)[2]);
  const head = ledger.head(id);
  if (head == null) {
    send(response, 404, { error: `no gate head ${id}` });
    return;
  }
  if (request.method === "POST" && url.searchParams.get("release") === "1") {
    ledger.dropHead(id, "its client stopped, so it left the gate queue");
    headSeen.delete(id);
    signal();
    send(response, 200, {});
    return;
  }
  headSeen.set(id, performance.now());
  if (head.batch != null && head.state === "batched")
    clientSeen.set(head.batch, performance.now());
  const batch = head.batch == null ? null : ledger.job(head.batch);
  const ahead = ledger
    .heads()
    .filter(({ state, id: other }) => state === "queued" && other < id).length;
  send(response, 200, {
    ...head,
    ahead,
    running: ledger
      .live()
      .find(({ label, state }) => label === BATCH && state !== "queued")?.id,
    batchState: batch?.state ?? null,
    batchWorker: batch?.worker ?? null,
  });
}

function queueHead(
  {
    head,
    driver,
    credential,
  }: { head?: string; driver?: string; credential?: string },
  response: ServerResponse,
): void {
  if (head == null || driver == null || !/^[\w./-]+$/.test(head)) {
    send(response, 400, { error: "a gate head needs a head and a driver" });
    return;
  }
  if (gateCredential == null || credential !== gateCredential) {
    send(response, 403, {
      error: "only the gate's credential may queue a head for the gate",
    });
    return;
  }
  const id = ledger.queueHead(head, driver, Date.now());
  headSeen.set(id, performance.now());
  signal();
  send(response, 200, { id });
}

function startedBatch(head: string, batches: Set<number>): string | null {
  for (const batch of batches) {
    const job = ledger.job(batch);
    if (job != null && job.state !== "queued")
      return `${head} is in gate batch job ${batch}, which started its merge on ${job.worker ?? "its worker"}, so it lands or fails with that batch`;
  }
  return null;
}

function withdrawHead(
  {
    head,
    credential,
    by = "an unnamed client",
  }: { head?: string; credential?: string; by?: string },
  response: ServerResponse,
): void {
  if (gateCredential == null || credential !== gateCredential) {
    send(response, 403, {
      error: "only the gate's credential may withdraw a head from the gate",
    });
    return;
  }
  const entries = ledger
    .heads()
    .filter((entry) => entry.head === head && entry.state !== "done");
  if (head == null || entries.length === 0) {
    send(response, 404, {
      error: `${head ?? "that head"} isn't queued for the gate or in a batch that hasn't started`,
    });
    return;
  }
  const batches = new Set<number>();
  for (const { batch } of entries) if (batch != null) batches.add(batch);
  const started = startedBatch(head, batches);
  if (started != null) {
    send(response, 409, { error: started });
    return;
  }
  if (isPlanted("withdraw-keeps-heads")) {
    send(response, 200, { batches: [...batches] });
    return;
  }
  ledger.withdrawHead(
    head,
    `withdrawn by ${by}: ${head} left the gate queue without being gated; queue it again to gate it`,
  );
  for (const batch of batches) {
    const job = ledger.job(batch);
    if (job == null) continue;
    const rest = ledger.rebatch(batch);
    if (rest.length === 0)
      finish(job, CANCELED, `canceled: every head in it was withdrawn`);
    else
      note(
        batch,
        `${head} was withdrawn by ${by}, so the batch gates ${rest.join(", ")} without it`,
      );
  }
  logLine(`scheduler: ${head} was withdrawn from the gate by ${by}`);
  signal();
  send(response, 200, { batches: [...batches] });
}

interface Asked {
  name: string;
  id: number;
  attempt: number;
  plan: Array<number>;
}

function regrant(asked: Asked, response: ServerResponse): void {
  const live = ledger.live();
  const job = live.find(({ id }) => id === asked.id);
  if (
    job?.state !== "running" ||
    job.worker !== asked.name ||
    job.attempt !== asked.attempt
  ) {
    send(response, 410, { error: "not this attempt's running job" });
    return;
  }
  const worker = ledger.workers().find(({ name }) => name === asked.name);
  const isPlan =
    Array.isArray(asked.plan) &&
    asked.plan.length > 0 &&
    asked.plan.every((ms) => Number.isFinite(ms) && ms >= 0);
  if (worker == null || !isPlan) {
    send(response, 400, {
      error: `job ${job.id} sent no plan of test durations to regrant from`,
    });
    return;
  }
  const now = Date.now();
  const others = besideOn(job, worker, occupied([worker], now));
  const found = regrantOf(
    job,
    asked.plan,
    worker,
    others,
    live.filter((other) => other.state === "queued"),
    now,
  );
  if (found != null && found.victims.length > 0) {
    const gone = new Set(found.victims.map(({ id }) => id));
    preempted(
      job,
      worker,
      found.victims,
      others.filter(({ id }) => !gone.has(id)),
      now,
    );
  }
  const memory = found?.memory ?? admitted(job, worker);
  const workers = found?.workers ?? job.given ?? 1;
  ledger.recordRegrant(job.id, memory, workers);
  signal();
  send(response, 200, {
    memory,
    workers,
    critical: found?.critical ?? null,
    reserved: found?.reserved ?? 0,
    borrowed: found?.borrowed ?? 0,
  });
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.headers.authorization !== `Bearer ${token}`) {
    send(response, 401, { error: "unauthorized" });
    return;
  }
  const url = new URL(request.url ?? "/", "http://scheduler");
  const body = await read(request);
  const key = `${request.method} ${url.pathname}`;
  switch (key) {
    case "POST /jobs": {
      timed("submit", () =>
        submit(
          JSON.parse(body.toString()) as Partial<Spec> & {
            credential?: string;
          },
          response,
        ),
      );
      break;
    }
    case "POST /gate": {
      queueHead(
        JSON.parse(body.toString()) as {
          head?: string;
          driver?: string;
          credential?: string;
        },
        response,
      );
      break;
    }
    case "POST /gate/withdraw": {
      withdrawHead(
        JSON.parse(body.toString()) as {
          head?: string;
          credential?: string;
          by?: string;
        },
        response,
      );
      break;
    }
    case "POST /poll": {
      await poll(JSON.parse(body.toString()) as Poll, response);
      break;
    }
    case "POST /regrant": {
      regrant(JSON.parse(body.toString()) as Asked, response);
      break;
    }
    case "GET /status": {
      timed("status", () => status(response));
      break;
    }
    case "POST /drain": {
      const { drain, pid } = JSON.parse(body.toString()) as {
        drain: boolean;
        pid?: number;
      };
      setDrain(
        drain
          ? Number.isSafeInteger(pid) && Number(pid) > 0
            ? Number(pid)
            : process.pid
          : null,
      );
      logLine(
        `scheduler: ${drain ? `draining for a deploy (pid ${admission.deployer}): no job starts until it ends` : "admitting jobs again"}`,
      );
      status(response);
      break;
    }
    default: {
      if (url.pathname.startsWith("/jobs/"))
        await jobRoute(request, url, body, response);
      else if (url.pathname.startsWith("/gate/"))
        gateRoute(request, url, response);
      else send(response, 404, { error: "not found" });
    }
  }
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    await route(request, response);
  } catch (error) {
    const fault = fail(error);
    if (!response.headersSent)
      send(response, fault == null ? 400 : 507, {
        error: fault ?? reason(error),
      });
  }
}

tick();
startup.isServing = true;
if (server.listening)
  logLine(
    `scheduler coordinator listening on ${values.host}:${values.port}: its ledger opened, so it takes work on the socket it held`,
  );
else listen("");
setInterval(() => {
  try {
    timed("tick", tick);
  } catch (error) {
    if (fail(error) == null)
      logLine(`scheduler: tick failed: ${reason(error)}`);
  }
}, TICK);
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.on(name, () => {
    server.close();
    ledger.db.close();
    process.exit(0);
  });
