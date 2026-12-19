#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { partBudget } from "#scripts/fast-plan";
import type { Class, Job, Spec, Worker } from "./ledger.ts";
import { isOffered } from "./ledger.ts";
import {
  call,
  CLIENT_HEARTBEAT,
  INFRASTRUCTURE,
  isPlanted,
  OUTAGE,
  scale,
  seconds,
  settings,
} from "./shared.ts";

type Status = {
  workers: Array<Worker & { online: boolean; loads: Array<number> }>;
  jobs: Array<Job & { why: string | null }>;
  recent: Array<Job>;
};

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

async function status(): Promise<Status> {
  try {
    const response = await call("/status", { timeout: seconds(20) });
    const body = (await response.json()) as Status & { error?: string };
    const infrastructure = refusal(body);
    if (infrastructure != null) return infra(infrastructure);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return body;
  } catch (error) {
    return infra(
      `the scheduler coordinator at ${settings().url} doesn't answer (${reason(error)}); ${COORDINATOR_CHECK}`,
    );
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
      Object.entries(dims).every(
        ([key, value]) => worker.dims[key] === value,
      ) &&
      devices.every((device) => isOffered(worker, device)),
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
    execFileSync("cp", [git(["rev-parse", "--git-path", "index"]), index]);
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
      failure = reason(error).split("\n").slice(-2).join(" ");
      await delay(seconds(2));
    }
  }
  return `${worker.host}: ${failure}`;
}

async function stage(
  workers: Array<Worker>,
): Promise<{ commit: string; tree: string; staged: Array<string> }> {
  const commit = snapshot();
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
  return { commit, tree, staged };
}

type Request = Omit<Spec, "limit"> & { limit?: number; alone?: boolean };

async function submit(spec: Request): Promise<number> {
  let body: { id?: number; error?: string };
  let status = 0;
  try {
    const response = await call("/jobs", {
      body: {
        ...spec,
        credential: process.env.NATIVIUM_SCHEDULER_GATE_CREDENTIAL,
      },
      timeout: seconds(20),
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
  if (body.id != null) return body.id;
  process.stderr.write(
    `scheduler: refused: ${body.error ?? `HTTP ${status}`}\n`,
  );
  return process.exit(2);
}

async function heartbeat(id: number, isRelease = false): Promise<void> {
  try {
    await call(`/jobs/${id}/client${isRelease ? "?release=1" : ""}`, {
      method: "POST",
      timeout: seconds(isRelease ? 5 : 20),
    });
  } catch {}
}

async function chunk(
  id: number,
  offset: number,
): Promise<{ bytes: Uint8Array; exit: number | null; fault: string | null }> {
  const response = await call(`/jobs/${id}/log?offset=${offset}`, {
    timeout: seconds(40),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const exit = response.headers.get("x-exit");
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    exit: exit == null ? null : Number(exit),
    fault: response.headers.get("x-fault"),
  };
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
  let contact = Date.now();
  const since = { at: null as number | null };
  for (;;) {
    try {
      const { bytes, exit, fault } = await chunk(id, offset);
      contact = Date.now();
      process.stdout.write(bytes);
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
  process.exit(exit);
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
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      class: { type: "string", default: "fast" },
      dim: { type: "string", multiple: true },
      device: { type: "string", multiple: true },
      checkout: { type: "string" },
      here: { type: "boolean", default: false },
      mem: { type: "string", default: "0" },
      wait: { type: "string", default: process.env.NATIVIUM_WAIT ?? "1800" },
      env: { type: "string", multiple: true },
      nice: { type: "string", default: "0" },
      label: { type: "string" },
      toolchain: { type: "string", multiple: true },
      limit: { type: "string" },
      alone: { type: "boolean", default: false },
    },
  });
  const dims = pairs(values.dim);
  const devices = values.device ?? [];
  const checkout =
    values.here && !isPlanted("here")
      ? `${path.basename(git(["rev-parse", "--show-toplevel"]))}-${values.class}`
      : (values.checkout ?? null);
  const staging =
    checkout == null
      ? { commit: null, tree: null, staged: null }
      : await stage(candidates(await status(), dims, devices));
  return run({
    label: values.label ?? positionals.join(" "),
    class: values.class as Class,
    dims,
    devices,
    checkout,
    ...staging,
    memory: Number(values.mem),
    command: positionals,
    env: pairs(values.env),
    nice: Number(values.nice),
    wait: Number(values.wait),
    toolchain: pairs(values.toolchain),
    ...(values.limit != null && { limit: Number(values.limit) }),
    ...(values.alone && { alone: true }),
  });
}

async function fast(argv: Array<string>): Promise<never> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      gate: { type: "boolean", default: false },
      checkout: { type: "string" },
    },
  });
  const [part] = positionals;
  if (part !== "mac" && part !== "linux" && part !== "full")
    throw new TypeError("usage: cli.ts fast mac|linux|full [--gate]");
  const isGate = values.gate;
  const dims = { os: part === "linux" ? "linux" : "darwin" };
  const workers = candidates(await status(), dims);
  const [worker] = workers;
  if (worker == null)
    return infra(
      `no online scheduler worker has os=${dims.os}; check the workers with node scripts/scheduler/cli.ts status`,
    );
  const budget = partBudget(
    worker,
    part === "full" && isPlanted("full-partitioned") ? "mac" : part,
    isGate,
  );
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
    memory: budget,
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
    wait: Number(process.env.NATIVIUM_WAIT ?? 1800),
    toolchain: {},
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

async function show(): Promise<void> {
  const { workers, jobs, recent } = await status();
  for (const worker of workers) {
    const dims = Object.entries(worker.dims)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");
    line(
      `worker ${worker.name} on ${worker.host}: ${worker.online ? "online" : "offline"}, ${dims}, ${worker.slots} slots, ${worker.capacity} MB with ${worker.reserve} MB reserved for the gate (${worker.reserveSource}), memory level ${worker.level}`,
    );
    showLoads(worker.loads);
    for (const [device, { platform, count }] of Object.entries(worker.devices))
      line(
        `  device ${device} (${platform}, ${count} at once)${worker.quarantined[device] == null ? "" : `: held back, ${worker.quarantined[device]}`}`,
      );
  }
  for (const job of jobs)
    line(
      `job ${job.id} ${job.state} ${job.class} ${job.label}${job.worker == null ? "" : ` on ${job.worker}`}, attempt ${job.attempt}, ${job.memory} MB${job.why == null ? "" : `: ${job.why}`}`,
    );
  for (const job of recent)
    line(
      `job ${job.id} done ${job.class} ${job.label}: exit ${job.exit}, ${job.cpu} CPU seconds`,
    );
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
    await show();
    break;
  }
  default: {
    process.stderr.write(
      "usage: node scripts/scheduler/cli.ts run [--class gate|fast|device|background] [--dim k=v] [--device name] [--checkout name | --here] [--mem MB] [--limit s] [--label text] [--wait s] [--env K=V] [--nice n] -- command...\n       node scripts/scheduler/cli.ts fast mac|linux|full [--gate]\n       node scripts/scheduler/cli.ts status\n",
    );
    process.exitCode = 2;
  }
}
