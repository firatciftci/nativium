#!/usr/bin/env node
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { ceiling, modelOf, need, partOf } from "#scripts/fast-plan";
import type { Class, Head, Job, Preemptions, Spec, Worker } from "./ledger.ts";
import { hasDims, isOffered } from "./ledger.ts";
import {
  call,
  CANCELED,
  CLIENT_HEARTBEAT,
  digestOf,
  INFRASTRUCTURE,
  ioTimeout,
  isPlanted,
  OUTAGE,
  scale,
  seconds,
  settings,
  strictArgs,
  TAIL,
  usageExit,
  WORKER_TTL,
} from "./shared.ts";

type Status = {
  heads: Array<Head>;
  workers: Array<
    Worker & {
      online: boolean;
      loads: Array<number>;
      clamp: string | null;
      held?: Array<string>;
    }
  >;
  jobs: Array<Job & { grant: number | null; why: string | null }>;
  recent: Array<Job>;
  preemptions: Preemptions;
  reclaims: Array<{ worker: string; count: number; size: number }>;
  since?: number;
};

const RECONNECT = WORKER_TTL + seconds(30);

const SSH =
  "ssh -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4";
const COORDINATOR_CHECK =
  "check launchctl print gui/$(id -u)/dev.nativium.scheduler and its log in ~/Library/Logs/nativium-scheduler/err.log";
const FAULT_LIMIT = seconds(60);

function infra(text: string): never {
  process.stderr.write(`infrastructure failure: ${text}\n`);
  process.exit(INFRASTRUCTURE);
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function refusal(body: { error?: string }): string | null {
  const { error } = body;
  return error?.startsWith("infrastructure failure: ") === true
    ? error.slice("infrastructure failure: ".length)
    : null;
}

async function reachable(): Promise<Status | string> {
  try {
    const response = await call("/status", { timeout: ioTimeout(20_000) });
    const body = (await response.json()) as Status & { error?: string };
    const infrastructure = refusal(body);
    if (infrastructure != null) return infrastructure;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return body;
  } catch (error) {
    return `the scheduler coordinator at ${settings().url} doesn't answer (${reason(error)}); ${COORDINATOR_CHECK}`;
  }
}

async function status(): Promise<Status> {
  const got = await reachable();
  return typeof got === "string" ? infra(got) : got;
}

function absence(
  got: Status,
  dims: Record<string, string>,
  devices: Array<string>,
): { waiting: string; gone: string } | null {
  const now = Date.now();
  const wanted = Object.entries(dims)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  const known = got.workers.filter(
    (worker) =>
      now - worker.seen <= RECONNECT &&
      candidates(
        { ...got, workers: [{ ...worker, online: true }] },
        dims,
        devices,
      ).length > 0,
  );
  const wait = Math.round(RECONNECT / seconds(1));
  if (known.length > 0) {
    const names = known
      .map(
        (worker) =>
          `${worker.name}, last seen ${Math.round((now - worker.seen) / seconds(1))} s ago`,
      )
      .join("; ");
    return {
      waiting: `the scheduler worker with ${wanted} isn't online (${names}); waiting up to ${wait} s for it to reconnect`,
      gone: `no online scheduler worker has ${wanted}: ${names}, and it didn't reconnect within ${wait} s; check the workers with node scripts/scheduler/cli.ts status`,
    };
  }
  if (got.since != null && now - got.since < WORKER_TTL) {
    const ago = Math.round((now - got.since) / seconds(1));
    return {
      waiting: `the scheduler coordinator restarted ${ago} s ago, and no worker with ${wanted} has registered since; waiting up to ${wait} s for one`,
      gone: `no online scheduler worker has ${wanted}: the coordinator restarted, and none registered within ${wait} s; ${COORDINATOR_CHECK}`,
    };
  }
  return null;
}

async function online(
  dims: Record<string, string>,
  devices: Array<string> = [],
): Promise<Array<Worker>> {
  const deadline = Date.now() + RECONNECT;
  let isTold = false;
  for (;;) {
    const got = await reachable();
    const workers =
      typeof got === "string" ? [] : candidates(got, dims, devices);
    if (workers.length > 0) return workers;
    const missing =
      typeof got === "string"
        ? {
            waiting: `${got}; waiting up to ${Math.round(RECONNECT / seconds(1))} s for it`,
            gone: got,
          }
        : absence(got, dims, devices);
    const wanted = Object.entries(dims)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");
    if (missing == null)
      return infra(
        `no online scheduler worker has ${wanted}, and none is registered; check the workers with node scripts/scheduler/cli.ts status`,
      );
    if (Date.now() >= deadline || isPlanted("no-reconnect-wait"))
      return infra(missing.gone);
    if (!isTold) process.stderr.write(`scheduler: ${missing.waiting}\n`);
    isTold = true;
    await delay(Math.max(50, seconds(2)));
  }
}

function candidates(
  { workers }: Status,
  dims: Record<string, string>,
  devices: Array<string> = [],
): Array<Worker> {
  return workers.filter(
    (worker) =>
      worker.online &&
      (isPlanted("stage-role")
        ? Object.entries(dims).every(
            ([key, value]) => worker.dims[key] === value,
          ) && devices.every((device) => isOffered(worker, device))
        : hasDims({ staged: null, dims, devices }, worker)),
  );
}

function git(args: Array<string>, env: Record<string, string> = {}): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function snapshot(): string {
  const index = path.join(
    os.tmpdir(),
    `scheduler-index-${process.pid}-${Date.now()}`,
  );
  try {
    execFileSync("cp", [
      ...(isPlanted("plain-index-copy") ? [] : ["-p"]),
      git(["rev-parse", "--git-path", "index"]),
      index,
    ]);
    git(["add", "-A"], { GIT_INDEX_FILE: index });
    const tree = git(["write-tree"], { GIT_INDEX_FILE: index });
    return git(["commit-tree", tree, "-p", "HEAD", "-m", "scheduler snapshot"]);
  } finally {
    rmSync(index, { force: true });
  }
}

async function push(worker: Worker, commit: string): Promise<string | null> {
  let failure = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      git(
        [
          "push",
          "-q",
          "-f",
          worker.remote,
          `${commit}:refs/snapshots/${commit}`,
        ],
        { GIT_SSH_COMMAND: SSH },
      );
      return null;
    } catch (error) {
      const lines = reason(error).split("\n");
      const named = lines.filter((line) =>
        /^(?:fatal|error|remote):/.test(line),
      );
      failure = (
        named.length > 0 && !isPlanted("push-tail") ? named : lines.slice(-2)
      ).join(" ");
      await delay(seconds(2));
    }
  }
  return `${worker.host}: ${failure}`;
}

function pinsOf(commit: string): Record<string, string> {
  const read = (file: string): string => {
    try {
      return git(["show", `${commit}:${file}`]);
    } catch {
      return "";
    }
  };
  const found = {
    xcode: read(".xcode-version"),
    rust: /^channel\s*=\s*"([^"]+)"/m.exec(read("rust-toolchain.toml"))?.[1],
    ndk: /ndkVersion\s*=\s*"([^"]+)"/.exec(
      read("hosts/android/build.gradle.kts"),
    )?.[1],
  };
  return Object.fromEntries(
    Object.entries(found).filter(
      (entry): entry is [string, string] => entry[1] != null && entry[1] !== "",
    ),
  );
}

function commitOf(given: string): string {
  try {
    return git(["rev-parse", "--verify", "--quiet", given.concat("^{commit}")]);
  } catch {
    process.stderr.write(
      `scheduler: --commit ${given} names no commit in this repository\n`,
    );
    return process.exit(usageExit());
  }
}

async function stage(
  workers: Array<Worker>,
  pinned: string | null = null,
): Promise<{
  commit: string;
  tree: string;
  staged: Array<string>;
  pins: Record<string, string>;
}> {
  const commit =
    pinned == null || isPlanted("commit-ignored") ? snapshot() : pinned;
  const tree = git(["show", "-s", "--format=%T", commit]);
  const staged: Array<string> = [];
  const failures: Array<string> = [];
  for (const worker of workers) {
    const failure = await push(worker, commit);
    if (failure == null) staged.push(worker.host);
    else failures.push(failure);
  }
  if (staged.length === 0)
    infra(
      `pushing the snapshot ${commit.slice(0, 12)} failed on every matching host (${failures.join("; ") || "no online worker matches"}); check ssh to them and their disks`,
    );
  return { commit, tree, staged, pins: pinsOf(commit) };
}

type Request = Omit<
  Spec,
  "limit" | "workers" | "origin" | "fitted" | "wait"
> & { wait?: number; limit?: number; workers?: number; alone?: boolean };

function agentOf(): string | null {
  const named = process.env.NATIVIUM_AGENT;
  if (named != null && named !== "") return named;
  try {
    return path.basename(git(["rev-parse", "--show-toplevel"]));
  } catch {
    return null;
  }
}

const tokens = new Map<number, string>();

async function submit(spec: Request): Promise<number> {
  let body: { id?: number; error?: string };
  let status = 0;
  const token = randomUUID();
  try {
    const response = await call("/jobs", {
      body: {
        ...spec,
        token,
        origin: {
          host: os.hostname(),
          user: os.userInfo().username,
          pid: process.pid,
          agent: agentOf(),
        },
        credential: process.env.NATIVIUM_SCHEDULER_GATE_CREDENTIAL,
      },
      timeout: ioTimeout(20_000),
    });
    status = response.status;
    body = (await response.json()) as { id?: number; error?: string };
  } catch (error) {
    return infra(
      `submitting to the scheduler coordinator at ${settings().url} failed (${reason(error)}); ${COORDINATOR_CHECK}`,
    );
  }
  const infrastructure = refusal(body);
  if (infrastructure != null) return infra(infrastructure);
  if (body.id != null) {
    tokens.set(body.id, token);
    return body.id;
  }
  process.stderr.write(
    `scheduler: refused: ${body.error ?? `HTTP ${status}`}\n`,
  );
  return process.exit(2);
}

async function heartbeat(id: number, isRelease = false): Promise<void> {
  try {
    await call(`/jobs/${id}/client${isRelease ? "?release=1" : ""}`, {
      method: "POST",
      timeout: ioTimeout(isRelease ? 5000 : 20_000),
    });
  } catch {}
}

async function chunk(
  id: number,
  offset: number,
  tail: string | null,
): Promise<{
  bytes: Uint8Array;
  exit: number | null;
  fault: string | null;
  size: number;
  hasDiverged: boolean;
}> {
  const query = tail == null ? "" : `&tail=${tail}`;
  const response = await call(`/jobs/${id}/log?offset=${offset}${query}`, {
    timeout: ioTimeout(40_000),
  });
  if (response.status === 404 && !isPlanted("gone-job-retried"))
    return infra(
      `job ${id} is gone from the scheduler coordinator's ledger, as when a deploy rolls the ledger back to before the job was submitted; submit it again`,
    );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const token = response.headers.get("x-token");
  const own = tokens.get(id);
  if (
    own != null &&
    token != null &&
    token !== own &&
    !isPlanted("job-token-ignored")
  )
    return infra(
      `job ${id} on the scheduler coordinator is another client's job, not the one this client submitted (its submission token differs), as when a ledger rolled back by a deploy issues the id again; submit it again`,
    );
  const exit = response.headers.get("x-exit");
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    exit: exit == null ? null : Number(exit),
    fault: response.headers.get("x-fault"),
    size: Number(response.headers.get("x-size") ?? 0),
    hasDiverged: response.headers.has("x-diverged"),
  };
}

async function commonPrefix(id: number, printed: Buffer): Promise<number> {
  let at = 0;
  for (;;) {
    const { bytes, size } = await chunk(id, at, null);
    const limit = Math.min(bytes.length, printed.length - at);
    for (let index = 0; index < limit; index++)
      if (bytes[index] !== printed[at + index]) return at + index;
    at += limit;
    if (at >= printed.length || at >= size || bytes.length === 0) return at;
  }
}

function watchFault(
  id: number,
  fault: string | null,
  since: { at: number | null },
): void {
  if (fault == null) {
    since.at = null;
    return;
  }
  if (since.at == null) {
    since.at = Date.now();
    process.stderr.write(
      `scheduler: job ${id}'s output is held: ${fault.replace(/^infrastructure failure: /, "")}\n`,
    );
  }
  if (Date.now() - since.at > FAULT_LIMIT)
    infra(
      `job ${id}'s output was held for ${Math.round(FAULT_LIMIT / 1000 / scale)} s: ${fault.replace(/^infrastructure failure: /, "")}`,
    );
}

async function follow(id: number): Promise<number> {
  let offset = 0;
  let printed = Buffer.alloc(0);
  let contact = Date.now();
  const since = { at: null as number | null };
  for (;;) {
    try {
      const tail = digestOf(printed.subarray(Math.max(0, offset - TAIL)));
      const { bytes, exit, fault, hasDiverged } = await chunk(
        id,
        offset,
        offset === 0 ? null : tail,
      );
      contact = Date.now();
      if (hasDiverged) {
        const kept = await commonPrefix(id, printed);
        process.stderr.write(
          `scheduler: job ${id}'s log on the coordinator differs from the ${offset} bytes printed after byte ${kept}, as when a deploy rolls its ledger back, so the client prints the coordinator's log from there\n`,
        );
        offset = kept;
        printed = printed.subarray(0, kept);
        continue;
      }
      process.stdout.write(bytes);
      printed = Buffer.concat([printed, bytes]);
      offset += bytes.length;
      if (exit != null) return exit;
      watchFault(id, fault, since);
    } catch (error) {
      if (Date.now() - contact > OUTAGE)
        return infra(
          `lost the scheduler coordinator at ${settings().url} for ${Math.round(OUTAGE / 1000 / scale)} s while following job ${id} (${reason(error)}); the job stops once its client lease lapses; ${COORDINATOR_CHECK}`,
        );
      if (isPlanted("follow-offset")) offset = 0;
      await delay(Math.max(10, seconds(1)));
    }
  }
}

async function run(spec: Request): Promise<never> {
  const id = await submit(spec);
  process.stderr.write(`scheduler: job ${id} (${spec.class} ${spec.label})\n`);
  const timer = setInterval(() => void heartbeat(id), CLIENT_HEARTBEAT);
  for (const [signal, number] of [
    ["SIGINT", 2],
    ["SIGTERM", 15],
    ["SIGHUP", 1],
  ] as const)
    process.on(signal, () => {
      clearInterval(timer);
      void heartbeat(id, true).finally(() => process.exit(128 + number));
    });
  const exit = await follow(id);
  clearInterval(timer);
  if (exit === CANCELED)
    process.stderr.write(
      `scheduler: job ${id} was canceled by its submitter, so this client exits ${CANCELED}\n`,
    );
  process.exit(exit);
}

async function cancel(argv: Array<string>): Promise<never> {
  const usage = "node scripts/scheduler/cli.ts cancel <job> [--reason <text>]";
  const { values, positionals } =
    strictArgs(
      {
        args: argv,
        allowPositionals: true,
        options: { reason: { type: "string" } },
      },
      usage,
    ) ?? process.exit(usageExit());
  const [id, ...extra] = positionals;
  if (id == null || !/^\d+$/.test(id) || extra.length > 0) {
    process.stderr.write(`usage: ${usage}\n`);
    return process.exit(usageExit());
  }
  let answer: { state?: string; error?: string };
  try {
    const response = await call(`/jobs/${id}/cancel`, {
      body: {
        user: os.userInfo().username,
        host: os.hostname(),
        agent: agentOf(),
        reason: values.reason,
      },
      timeout: ioTimeout(20_000),
    });
    answer = (await response.json()) as typeof answer;
  } catch (error) {
    return infra(
      `canceling job ${id} at ${settings().url} failed (${reason(error)}); ${COORDINATOR_CHECK}`,
    );
  }
  if (answer.error != null) {
    process.stderr.write(`scheduler: refused: ${answer.error}\n`);
    return process.exit(2);
  }
  process.stderr.write(
    answer.state === "queued"
      ? `scheduler: job ${id} was queued and is removed\n`
      : `scheduler: job ${id} is stopping on its worker\n`,
  );
  return process.exit(0);
}

type Queued = Head & {
  ahead: number;
  running: number | null;
  batchState: string | null;
  batchWorker: string | null;
};

async function gateCall(
  route: string,
  body?: unknown,
): Promise<Queued & { error?: string }> {
  const response = await call(route, { body, timeout: ioTimeout(20_000) });
  const answer = (await response.json()) as Queued & { error?: string };
  if (!response.ok)
    infra(
      answer.error ??
        `the coordinator answered HTTP ${response.status} for ${route}`,
    );
  return answer;
}

async function release(id: number): Promise<void> {
  try {
    await call(`/gate/${id}?release=1`, {
      method: "POST",
      timeout: ioTimeout(5000),
    });
  } catch {}
}

function where(queued: Queued): string {
  if (queued.state === "batched")
    return `in gate batch job ${queued.batch}${queued.batchWorker == null ? ", waiting for the gate driver" : ` on ${queued.batchWorker}`}`;
  const behind =
    queued.running == null ? "" : `, behind gate batch job ${queued.running}`;
  return `queued for the gate, ${queued.ahead} ahead${behind}`;
}

async function enqueue(head: string, driver: string): Promise<number> {
  try {
    const { id } = await gateCall("/gate", {
      head,
      driver: path.resolve(driver),
      credential: process.env.NATIVIUM_SCHEDULER_GATE_CREDENTIAL,
    });
    return id;
  } catch (error) {
    return infra(
      `the scheduler coordinator at ${settings().url} doesn't answer (${reason(error)}); ${COORDINATOR_CHECK}`,
    );
  }
}

async function lookup(id: number): Promise<Queued | null> {
  try {
    return await gateCall(`/gate/${id}`);
  } catch {
    return null;
  }
}

async function settle(queued: Queued): Promise<never> {
  if (queued.batch != null) await follow(queued.batch);
  process.stdout.write(`${queued.result ?? ""}\n`);
  process.exit(queued.exit ?? INFRASTRUCTURE);
}

async function withdraw(positionals: Array<string>): Promise<never> {
  const [head, ...extra] = positionals;
  if (head == null || extra.length > 0) {
    process.stderr.write(
      "usage: node scripts/scheduler/cli.ts gate --withdraw <head>\n",
    );
    return process.exit(usageExit());
  }
  let answer: { batches?: Array<number>; error?: string };
  try {
    const response = await call("/gate/withdraw", {
      body: {
        head,
        credential: process.env.NATIVIUM_SCHEDULER_GATE_CREDENTIAL,
        by: `${agentOf() ?? os.userInfo().username}@${os.hostname()}`,
      },
      timeout: ioTimeout(20_000),
    });
    answer = (await response.json()) as typeof answer;
  } catch (error) {
    return infra(
      `withdrawing ${head} at ${settings().url} failed (${reason(error)}); ${COORDINATOR_CHECK}`,
    );
  }
  if (answer.error != null) {
    process.stderr.write(`scheduler: refused: ${answer.error}\n`);
    return process.exit(2);
  }
  const batches = answer.batches ?? [];
  process.stderr.write(
    `scheduler: ${head} left the gate${batches.length === 0 ? " queue" : `, and gate batch job ${batches.join(", ")} runs without it`}\n`,
  );
  return process.exit(0);
}

async function gate(argv: Array<string>): Promise<never> {
  const { values, positionals } =
    strictArgs(
      {
        args: argv,
        allowPositionals: true,
        options: {
          driver: { type: "string" },
          wait: { type: "string", default: "7200" },
          withdraw: { type: "boolean", default: false },
        },
      },
      "node scripts/scheduler/cli.ts gate <head>",
    ) ?? process.exit(usageExit());
  if (values.withdraw) return withdraw(positionals);
  const [head, ...extra] = positionals;
  if (head == null || values.driver == null || extra.length > 0) {
    process.stderr.write(
      "usage: node scripts/scheduler/cli.ts gate <head> --driver <path> [--wait s]\n       node scripts/scheduler/cli.ts gate --withdraw <head>\n",
    );
    process.exit(usageExit());
  }
  const id = await enqueue(head, values.driver);
  for (const [signal, number] of [
    ["SIGINT", 2],
    ["SIGTERM", 15],
    ["SIGHUP", 1],
  ] as const)
    process.on(signal, () => {
      void release(id).finally(() => process.exit(128 + number));
    });
  const deadline = Date.now() + seconds(Number(values.wait));
  let contact = Date.now();
  let said = "";
  for (;;) {
    const queued = await lookup(id);
    if (queued != null) contact = Date.now();
    else if (Date.now() - contact > OUTAGE)
      infra(
        `lost the scheduler coordinator at ${settings().url} for ${Math.round(OUTAGE / 1000 / scale)} s while ${head} waited for the gate; ${COORDINATOR_CHECK}`,
      );
    if (queued?.state === "done") await settle(queued);
    const now = queued == null ? said : where(queued);
    if (now !== said) process.stderr.write(`scheduler: ${head} ${now}\n`);
    said = now;
    if (Date.now() > deadline) {
      await release(id);
      infra(
        `${head} waited ${values.wait} s for the gate (${said}); it left the queue; if that batch is hung, stop it, then queue again`,
      );
    }
    await delay(Math.max(10, seconds(2)));
  }
}

function pairs(list: Array<string> | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  const items = list ?? [];
  for (const pair of items) {
    const at = pair.indexOf("=");
    if (at <= 0) throw new TypeError(`expected KEY=VALUE, got ${pair}`);
    result[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return result;
}

async function runCommand(argv: Array<string>): Promise<never> {
  const { values, positionals } =
    strictArgs(
      {
        args: argv,
        allowPositionals: true,
        options: {
          class: { type: "string" },
          dim: { type: "string", multiple: true },
          device: { type: "string", multiple: true },
          checkout: { type: "string" },
          here: { type: "boolean", default: false },
          commit: { type: "string" },
          mem: { type: "string", default: "0" },
          workers: { type: "string" },
          wait: { type: "string" },
          env: { type: "string", multiple: true },
          nice: { type: "string", default: "0" },
          label: { type: "string" },
          toolchain: { type: "string", multiple: true },
          limit: { type: "string" },
          alone: { type: "boolean", default: false },
          skip: { type: "string", multiple: true },
        },
      },
      "node scripts/scheduler/cli.ts run",
      "-- command...",
    ) ?? process.exit(usageExit());
  const dims = pairs(values.dim);
  const devices = values.device ?? [];
  const klass = values.class ?? (devices.length > 0 ? "device" : "background");
  const checkout =
    values.here && !isPlanted("here")
      ? `${path.basename(git(["rev-parse", "--show-toplevel"]))}-${klass}`
      : (values.checkout ?? null);
  if (checkout == null && values.commit != null) {
    process.stderr.write(
      "scheduler: --commit needs --checkout <name> or --here, the checkout it is checked out in\n",
    );
    process.exit(usageExit());
  }
  const pinned = values.commit == null ? null : commitOf(values.commit);
  const staging =
    checkout == null
      ? { commit: null, tree: null, staged: null }
      : await stage(await online(dims, devices), pinned);
  return run({
    label: values.label ?? positionals.join(" "),
    class: klass as Class,
    dims,
    devices,
    checkout,
    ...staging,
    memory: Number(values.mem),
    ...(values.workers != null && { workers: Number(values.workers) }),
    command: positionals,
    env: pairs(values.env),
    nice: Number(values.nice),
    ...waitOf(values.wait),
    toolchain: pairs(values.toolchain),
    ...(values.limit != null && { limit: Number(values.limit) }),
    ...(values.alone && { alone: true }),
    skipped: values.skip ?? [],
  });
}

function waitOf(asked: string | undefined): { wait?: number } {
  const wait =
    asked ??
    process.env.NATIVIUM_WAIT ??
    (isPlanted("wait-default-1800") ? "1800" : undefined);
  return wait == null ? {} : { wait: Number(wait) };
}

async function fast(argv: Array<string>): Promise<never> {
  const { values, positionals } =
    strictArgs(
      {
        args: argv,
        allowPositionals: true,
        options: {
          gate: { type: "boolean", default: false },
          checkout: { type: "string" },
          skip: { type: "string", multiple: true },
        },
      },
      "node scripts/scheduler/cli.ts fast mac|linux|full",
    ) ?? process.exit(usageExit());
  const [part, ...extra] = positionals;
  if (
    (part !== "mac" && part !== "linux" && part !== "full") ||
    extra.length > 0
  ) {
    process.stderr.write(
      "usage: node scripts/scheduler/cli.ts fast mac|linux|full [--gate] [--checkout <value>] [--skip <gate part>]...\n",
    );
    process.exit(usageExit());
  }
  const isGate = values.gate;
  const dims = { os: part === "linux" ? "linux" : "darwin" };
  const workers = await online(dims);
  const [worker] = workers;
  if (worker == null)
    return infra(`no online scheduler worker has os=${dims.os}`);
  const sized = partOf(
    part === "full" && isPlanted("full-partitioned") ? "mac" : part,
  );
  const cap = ceiling(sized, worker.cpus);
  const wanted = need(modelOf(sized), cap);
  const root = git(["rev-parse", "--show-toplevel"]);
  const checkout =
    values.checkout ??
    (isGate ? `gate${process.env.GATE_ID ?? ""}` : path.basename(root));
  return run({
    label: `fast ${part}`,
    class: isGate ? "gate" : "fast",
    dims,
    devices: [],
    checkout,
    ...(await stage(workers)),
    memory: Math.min(wanted, worker.capacity),
    workers: cap,
    command: ["pnpm", "fast"],
    env: {
      ...((part !== "full" || isPlanted("full-partitioned")) && {
        NATIVIUM_FAST_PART: part === "full" ? "mac" : part,
      }),
      ...(process.env.NATIVIUM_SCHEDULER_TEST_RUN != null && {
        NATIVIUM_SCHEDULER_TEST_RUN: process.env.NATIVIUM_SCHEDULER_TEST_RUN,
      }),
    },
    nice: isGate ? 0 : 10,
    ...waitOf(undefined),
    toolchain: {},
    skipped: values.skip ?? [],
  });
}

function line(text: string): void {
  process.stdout.write(`${text}\n`);
}

function showLoads(loads: Array<number>): void {
  if (loads.length === 0) return;
  line(
    `  host load at the end of its last hour's ${loads.length} jobs: median ${loads[Math.floor(loads.length / 2)]?.toFixed(1)}, max ${loads.at(-1)?.toFixed(1)}`,
  );
}

function showHeads(heads: Array<Head>): void {
  for (const head of heads)
    line(
      `gate head ${head.head}: ${head.state === "batched" ? `in gate batch job ${head.batch}` : "queued"}`,
    );
}

function jobLine(job: Status["jobs"][number]): string {
  const grant =
    job.grant == null || isPlanted("request-as-grant")
      ? ""
      : `granted ${job.grant} MB, `;
  const preempted =
    job.preempted == null
      ? ""
      : `, preempted once by gate job ${job.preempted} after ${job.lost ?? 0} s`;
  const origin =
    job.origin == null
      ? ""
      : `, submitted by ${job.origin.user}@${job.origin.host} (pid ${job.origin.pid})`;
  const skipped =
    job.skipped.length === 0 ? "" : `, with ${job.skipped.join(", ")} skipped`;
  return `job ${job.id} ${job.state} ${job.class} ${job.label}${job.worker == null ? "" : ` on ${job.worker}`}, attempt ${job.attempt}${origin}${skipped}, ${grant}requested ${job.declared} MB, estimated ${job.memory} MB${preempted}${job.why == null ? "" : `: ${job.why}`}`;
}

function showDisk(
  { disk, diskFloor, diskSource }: Worker,
  reclaim: { count: number; size: number } | undefined,
): void {
  if (disk == null) return;
  const reclaimed =
    reclaim == null
      ? ""
      : `; reclaimed build output from ${reclaim.count} checkout${reclaim.count === 1 ? "" : "s"} in the last 24 h, ${(reclaim.size / 1000).toFixed(1)} GB`;
  line(
    `  disk: ${(disk.free / 1000).toFixed(1)} GB free of ${(disk.total / 1000).toFixed(1)} GB; agents need ${(diskFloor / 1000).toFixed(1)} GB free (${diskSource})${reclaimed}`,
  );
}

function showHeld({ held = [] }: Status["workers"][number]): void {
  for (const reason of held) line(`  problem: ${reason}`);
}

function recentLine(job: Job): string {
  const origin =
    job.origin == null
      ? ""
      : ` from ${job.origin.user}@${job.origin.host} (pid ${job.origin.pid})`;
  const grew = job.disk == null ? "" : `, its checkout grew ${job.disk} MB`;
  return `job ${job.id} done ${job.class} ${job.label}${origin}: exit ${job.exit}, ${job.cpu} CPU seconds${grew}`;
}

async function show(): Promise<void> {
  const { heads, workers, jobs, recent, preemptions, reclaims } =
    await status();
  showHeads(heads);
  if (preemptions.count > 0)
    line(
      `preempted in the last 24 h: ${preemptions.count} agent job${preemptions.count === 1 ? "" : "s"}, losing ${preemptions.lost} s of their work (${preemptions.kinds.map((kind) => `${kind.count} ${kind.class} for ${kind.part}, ${kind.lost} s`).join("; ")}); by job: ${preemptions.jobs.map((job) => `${job.id} (${job.label}) lost ${job.lost} s to job ${job.gate}`).join(", ")}`,
    );
  for (const worker of workers) {
    const dims = Object.entries(worker.dims)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");
    line(
      `worker ${worker.name} on ${worker.host}: ${worker.online ? "online" : "offline"}, ${dims}, ${worker.slots} slots, ${worker.capacity} MB with ${worker.reserve} MB reserved for the gate (${worker.reserveSource}), memory level ${worker.level}`,
    );
    if (worker.clamp != null) line(`  problem: ${worker.clamp}`);
    showLoads(worker.loads);
    showDisk(
      worker,
      reclaims.find(({ worker: name }) => name === worker.name),
    );
    showHeld(worker);
    for (const [device, { platform, count }] of Object.entries(worker.devices))
      line(
        `  device ${device} (${platform}, ${count} at once)${worker.quarantined[device] == null ? "" : `: held back, ${worker.quarantined[device]}`}`,
      );
  }
  for (const job of jobs) line(jobLine(job));
  for (const job of recent) line(recentLine(job));
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case "run": {
    await runCommand(rest);
    break;
  }
  case "fast": {
    await fast(rest);
    break;
  }
  case "status": {
    strictArgs({ args: rest }, "node scripts/scheduler/cli.ts status") ??
      process.exit(usageExit());
    await show();
    break;
  }
  case "gate": {
    await gate(rest);
    break;
  }
  case "cancel": {
    await cancel(rest);
    break;
  }
  default: {
    process.stderr.write(
      "usage: node scripts/scheduler/cli.ts run [--class background|device|gate] [--dim k=v] [--device name] [--checkout name | --here] [--commit sha] [--mem MB] [--limit s] [--label text] [--wait s] [--env K=V] [--nice n] -- command...\n       node scripts/scheduler/cli.ts fast mac|linux|full [--gate]\n       node scripts/scheduler/cli.ts gate <head> --driver <path> [--wait s]\n       node scripts/scheduler/cli.ts gate --withdraw <head>\n       node scripts/scheduler/cli.ts status\n       node scripts/scheduler/cli.ts cancel <job> [--reason <text>]\n",
    );
    process.exitCode = 2;
  }
}
