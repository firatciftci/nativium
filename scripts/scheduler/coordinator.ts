import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import process from "node:process";
import { parseArgs } from "node:util";
import type { Class, Job, Spec, Worker } from "./ledger.ts";
import {
  CLASSES,
  describe,
  explain,
  hasDims,
  isOnline,
  Ledger,
  pick,
  toolchainMismatch,
} from "./ledger.ts";
import {
  CLIENT_TTL,
  GATE_CREDENTIAL,
  HEARTBEAT,
  INFRASTRUCTURE,
  isPlanted,
  REPORT_EVERY,
  scale,
  seconds,
  settings,
  WORKER_TTL,
} from "./shared.ts";

type Poll = {
  name: string;
  host: string;
  remote: string;
  cpus: number;
  dims: Record<string, string>;
  toolchain: Record<string, string>;
  slots: number;
  capacity: number;
  level: number;
  running: Array<{ id: number; attempt: number }>;
  accepting: boolean;
};
type Orders = { stop: Array<{ id: number; attempt: number }>; run: Array<Job> };

const { values } = parseArgs({
  options: {
    state: { type: "string" },
    port: { type: "string", default: "0" },
    host: { type: "string", default: "127.0.0.1" },
    "gate-credential": { type: "string", default: GATE_CREDENTIAL },
  },
});
if (values.state == null) throw new Error("coordinator: --state is required");
const ledger = new Ledger(values.state);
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
const clientSeen = new Map<number, number>();
const workerSeen = new Map<number, number>();
const queuedAt = new Map<number, number>();
const polled = new Set<string>();
const LIMITS: Record<Class, number> = {
  gate: 900,
  fast: 1800,
  device: 1200,
  background: 3600,
};

ledger.prune(Date.now() - 7 * 86_400_000);
if (isPlanted("ledger-full")) {
  const { page_count: pages } = ledger.db
    .prepare("PRAGMA page_count")
    .get() as { page_count: number };
  ledger.db.exec(`PRAGMA max_page_count = ${pages}`);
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

function finish(job: Job, exit: number, text?: string): void {
  if (text != null) note(job.id, text);
  ledger.finish(job.id, exit, Date.now());
  nextReport.delete(job.id);
  clientSeen.delete(job.id);
  workerSeen.delete(job.id);
  queuedAt.delete(job.id);
  signal();
}

function lose(job: Job, reason: string): void {
  const worker = workerOf(job);
  const where = `${describe(job, Date.now())} on ${worker?.host ?? job.worker}`;
  if (job.state === "stopping") {
    finish(job, 143, `${where} stopped: ${reason}`);
    return;
  }
  if (job.attempt >= 2) {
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
  ledger.requeue(job.id);
  queuedAt.set(job.id, performance.now());
  nextReport.delete(job.id);
  signal();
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
  if (!isPlanted("wait-bound") && waited > seconds(job.wait)) {
    finish(
      job,
      INFRASTRUCTURE,
      `infrastructure failure: ${describe(job, now)} waited ${job.wait} s without starting: ${explain(job, workers, live, now)}; rerun later, or stop what holds it`,
    );
    return;
  }
  if (waited < (nextReport.get(job.id) ?? REPORT_EVERY / 6)) return;
  nextReport.set(job.id, waited + REPORT_EVERY);
  note(
    job.id,
    `waiting ${counted(waited)} s: ${explain(job, workers, live, now)}`,
  );
}

function tick(): void {
  const now = Date.now();
  const workers = ledger.workers();
  const live = ledger.live();
  for (const job of live) {
    if (
      !isPlanted("client-lease") &&
      sinceSeen(clientSeen, job.id) > CLIENT_TTL
    )
      cancel(
        job,
        `its client's heartbeat lapsed for ${counted(sinceSeen(clientSeen, job.id))} s`,
      );
    else if (job.state === "queued") review(job, workers, live, now);
    else if (
      !isPlanted("worker-lease") &&
      sinceSeen(workerSeen, job.id) > WORKER_TTL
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
  try {
    await once(changed, "change", { signal: AbortSignal.timeout(ms) });
  } catch {}
}

function validSpec(body: Partial<Spec>): Spec {
  const { command } = body;
  if (!CLASSES.includes(body.class!))
    throw new TypeError(`class must be one of ${CLASSES.join(", ")}`);
  if (!Array.isArray(command) || command.length === 0)
    throw new TypeError("command must be a nonempty array");
  return {
    label: (body.label ?? command.join(" ")).slice(0, 80),
    class: body.class!,
    dims: body.dims ?? {},
    checkout: body.checkout ?? null,
    commit: body.commit ?? null,
    tree: body.tree ?? null,
    staged: body.staged ?? null,
    toolchain: body.toolchain ?? {},
    limit: Number(body.limit ?? LIMITS[body.class!]),
    memory: Number(body.memory ?? 0),
    command: command.map(String),
    env: body.env ?? {},
    nice: Number(body.nice ?? 0),
    wait: Number(body.wait ?? 1800),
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

function dispatch(worker: Worker): Array<Job> {
  const now = Date.now();
  const live = ledger.live();
  const running = live.filter(
    (job) => job.worker === worker.name && job.state !== "queued",
  );
  const job = pick(
    live.filter(({ state }) => state === "queued"),
    worker,
    running,
    now,
  );
  if (job == null || !isReconciled()) return [];
  ledger.assign(job.id, worker.name, now);
  workerSeen.set(job.id, performance.now());
  nextReport.delete(job.id);
  const assigned = ledger.job(job.id);
  if (assigned == null) return [];
  note(
    job.id,
    `started on ${worker.host} (attempt ${assigned.attempt}, ${job.memory} MB)`,
  );
  return [assigned];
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

async function poll(body: Poll, response: ServerResponse): Promise<void> {
  const previous = polls.get(body.name);
  if (previous != null) previous.isSuperseded = true;
  const current = { isSuperseded: false };
  polls.set(body.name, current);
  signal();
  const { running, accepting, ...fields } = body;
  const worker: Worker = { ...fields, seen: Date.now() };
  ledger.saveWorker(worker);
  polled.add(worker.name);
  const listed = new Map(running.map(({ id, attempt }) => [id, attempt]));
  renew(worker, listed);
  const deadline = worker.seen + HEARTBEAT;
  for (;;) {
    const stop = stale(worker, listed);
    const run =
      accepting && !current.isSuperseded && stop.length === 0
        ? dispatch(worker)
        : [];
    if (
      stop.length > 0 ||
      run.length > 0 ||
      current.isSuperseded ||
      Date.now() >= deadline
    ) {
      if (polls.get(body.name) === current) polls.delete(body.name);
      send(response, 200, { stop, run });
      return;
    }
    await changeOrTimeout(deadline - Date.now());
  }
}

async function follow(
  id: number,
  offset: number,
  response: ServerResponse,
): Promise<void> {
  const deadline = Date.now() + LOG_WAIT;
  for (;;) {
    clientSeen.set(id, performance.now());
    const job = ledger.job(id);
    if (job == null) return;
    const headers = { "x-size": String(job.size) };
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

function status(response: ServerResponse): void {
  const now = Date.now();
  const workers = ledger.workers();
  const live = ledger.live();
  send(response, 200, {
    workers: workers.map((worker) => ({
      ...worker,
      online: isOnline(worker, now),
    })),
    jobs: live.map((job) => ({
      ...job,
      why: job.state === "queued" ? explain(job, workers, live, now) : null,
    })),
    recent: ledger.recent(10),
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
  workerSeen.set(job.id, performance.now());
  signal();
  send(response, 200, { uploaded: job.uploaded + body.length });
}

function exited(
  job: Job,
  { exit, size }: { exit: number; size: number },
  response: ServerResponse,
): void {
  if (size !== job.uploaded) {
    send(response, 409, { uploaded: job.uploaded });
    return;
  }
  finish(job, exit);
  send(response, 200, { exit });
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
  if (route === "GET log")
    await follow(job.id, Number(url.searchParams.get("offset") ?? 0), response);
  else if (route === "POST client") {
    if (url.searchParams.get("release") === "1")
      cancel(job, "its client stopped");
    else clientSeen.set(job.id, performance.now());
    send(response, 200, { state: job.state });
  } else if (route !== "POST output" && route !== "POST exit")
    send(response, 404, { error: "not found" });
  else if (!isCurrent) send(response, 410, { error: "not this attempt's job" });
  else if (route === "POST output")
    output(job, Number(url.searchParams.get("offset")), body, response);
  else
    exited(
      job,
      JSON.parse(body.toString()) as { exit: number; size: number },
      response,
    );
}

function submit(
  { credential, ...body }: Partial<Spec> & { credential?: string },
  response: ServerResponse,
): void {
  const spec = validSpec(body);
  const isClaimed =
    spec.class === "gate" &&
    !isPlanted("gate-identity") &&
    (gateCredential == null || credential !== gateCredential);
  if (isClaimed) {
    spec.class = "fast";
    delete spec.env.NATIVIUM_FAST_GATE;
  }
  let id: number;
  try {
    id = ledger.submit(spec, Date.now());
  } catch (error) {
    send(response, 507, {
      error: `infrastructure failure: the scheduler can't write its ledger in ${values.state} (${error instanceof Error ? error.message : String(error)}); free space on that disk (df -h ${values.state}), then rerun`,
    });
    return;
  }
  clientSeen.set(id, performance.now());
  queuedAt.set(id, performance.now());
  if (isClaimed)
    note(
      id,
      `job ${id} asked for the gate class without the gate's credential, so it runs in the fast class`,
    );
  signal();
  send(response, 200, { id });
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
  const path = `${request.method} ${url.pathname}`;
  switch (path) {
    case "POST /jobs": {
      submit(
        JSON.parse(body.toString()) as Partial<Spec> & { credential?: string },
        response,
      );
      break;
    }
    case "POST /poll": {
      await poll(JSON.parse(body.toString()) as Poll, response);
      break;
    }
    case "GET /status": {
      status(response);
      break;
    }
    default: {
      if (url.pathname.startsWith("/jobs/"))
        await jobRoute(request, url, body, response);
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
    if (!response.headersSent)
      send(response, 400, {
        error: error instanceof Error ? error.message : String(error),
      });
  }
}

const server = createServer((request, response) => {
  void handle(request, response);
});
server.requestTimeout = 0;
tick();
server.listen(Number(values.port), values.host, () => {
  const { port } = server.address() as AddressInfo;
  console.warn(`scheduler coordinator listening on ${values.host}:${port}`);
});
setInterval(
  () => {
    try {
      tick();
    } catch (error) {
      console.warn(
        `scheduler: tick failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  },
  Math.max(20, seconds(1)),
);
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.on(name, () => {
    server.close();
    ledger.db.close();
    process.exit(0);
  });
