import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { Job } from "./ledger.ts";
import { BATCH } from "./ledger.ts";
import {
  call,
  GATE_CREDENTIAL,
  ioTimeout,
  isPlanted,
  LIMIT_GRACE,
  refuseLiveLedger,
  retried,
  seconds,
  SETTINGS,
  strictArgs,
  usageExit,
} from "./shared.ts";

const PORT = 5299;
const TAILNET_PORT = 8444;
const LABEL = "dev.nativium.scheduler";
const WORKERS = {
  muktedir: {
    baseline: 5000,
    dims: "",
    parts: "fast linux=9000",
    floor: 6000,
    extra: "--jobs-slice=nativium-jobs.slice",
    devices:
      "sn-android=android:1,sn-android-2=android:1,sn-android-28=android:1,sn-android-tablet=android:1",
  },
  karger: {
    baseline: 8122,
    dims: "",
    parts: "fast mac=4000/fast full=8000,hosts=8000",
    floor: 8000,
    extra: "--gate-optional=hosts",
    devices:
      "sn-ios=ios:2,sn-ios-2=ios:2,sn-ios-26=ios:2,sn-ipad=ios:2,sn-iphone-duo=ios:2",
  },
};
const WORKER_LABEL = "dev.nativium.worker";
const JOB_KEY = ".ssh/nativium-jobs";
const EMULATOR_UNIT = "nativium-emu@";
const JOB_LAUNCHER = ".local/share/nativium/job-launcher.sh";
const JOB_KEY_SETUP = String.raw`set -e
cd ~/.ssh
[ -f nativium-jobs ] || ssh-keygen -q -t ed25519 -N "" -C nativium-jobs -f nativium-jobs
key=$(cut -d" " -f2 nativium-jobs.pub)
entry="restrict,from=\"127.0.0.1,::1\",command=\"/bin/sh $HOME/${JOB_LAUNCHER}\" $(cat nativium-jobs.pub)"
touch authorized_keys
if ! grep -qxF "$entry" authorized_keys; then
  cp authorized_keys authorized_keys.before-nativium
  status=0
  grep -vF "$key" authorized_keys > authorized_keys.nativium || status=$?
  [ "$status" -le 1 ]
  printf '%s\n' "$entry" >> authorized_keys.nativium
  chmod 600 authorized_keys.nativium
  mv authorized_keys.nativium authorized_keys
fi
[ -s nativium-jobs.known_hosts ] || ssh-keyscan -t ed25519 localhost > nativium-jobs.known_hosts 2>/dev/null
refusal=$(ssh -T -i nativium-jobs -o BatchMode=yes -o IdentitiesOnly=yes -o UserKnownHostsFile=nativium-jobs.known_hosts localhost id 2>&1 || true)
case "$refusal" in
*"job launcher: refused"*) ;;
*) echo "the job key ran id instead of being refused: $refusal" >&2; exit 1 ;;
esac`;
const SSH = [
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
];
const home = os.homedir();
const installed = path.join(home, ".local", "share", "nativium", "scheduler");
const here = import.meta.dirname;

function run(command: string, args: Array<string>, input?: string): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    input,
    stdio: [input == null ? "ignore" : "pipe", "pipe", "inherit"],
  });
}

export function bundle(
  repo: string,
  ref: string,
): { dir: string; digest: string; files: Array<string> } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scheduler-bundle-"));
  mkdirSync(path.join(dir, "scripts", "scheduler"), { recursive: true });
  const hash = createHash("sha256");
  const git = (args: Array<string>): string =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  const listed = (
    isPlanted("bundle-lists-trees")
      ? git(["ls-tree", "--name-only", ref, "scripts/scheduler/"]).split("\n")
      : git([
          "ls-tree",
          "--format=%(objecttype) %(path)",
          ref,
          "scripts/scheduler/",
        ])
          .split("\n")
          .filter((line) => line.startsWith("blob "))
          .map((line) => line.slice("blob ".length))
  ).filter(
    (file) =>
      !file.endsWith(".test.ts") &&
      (file.endsWith(".ts") || !isPlanted("bundle-scripts-only")),
  );
  const shared = isPlanted("bundle-without-fast-plan")
    ? []
    : ["scripts/fast-plan.ts"];
  const files = [...shared, ...listed];
  for (const file of files) {
    const text = isPlanted("deploy-worktree")
      ? readFileSync(path.join(repo, file), "utf8")
      : git(["show", `${ref}:${file}`]);
    writeFileSync(path.join(dir, file), text);
    hash.update(file).update(text);
  }
  const manifest = `${JSON.stringify({ type: "module", imports: { "#scripts/*": "./scripts/*.ts" } }, null, 2)}\n`;
  writeFileSync(path.join(dir, "package.json"), manifest);
  return {
    dir,
    digest: hash.update(manifest).digest("hex").slice(0, 16),
    files,
  };
}

function bootout(label: string): string {
  const service = `gui/$(id -u)/${label}`;
  return `launchctl bootout ${service} 2>/dev/null; for i in $(seq 100); do launchctl print ${service} > /dev/null 2>&1 || break; sleep 0.2; done`;
}

function reload(label: string, file: string): string {
  return `${bootout(label)}; launchctl bootstrap gui/$(id -u) ${file}`;
}

function isLoaded(label: string): boolean {
  try {
    execFileSync(
      "launchctl",
      ["print", `gui/${process.getuid?.() ?? 501}/${label}`],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

function secret(file: string): string {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 });
  }
  return readFileSync(file, "utf8").trim();
}

function tailnetUrl(): string {
  const { Self } = JSON.parse(run("tailscale", ["status", "--json"])) as {
    Self: { DNSName: string };
  };
  return `https://${Self.DNSName.replace(/\.$/, "")}:${TAILNET_PORT}`;
}

function plist(
  label: string,
  program: Array<string>,
  logs: string,
  extra = "",
): string {
  const strings = program
    .map((part) => `<string>${part.replaceAll("&", "&amp;")}</string>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>${strings}</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>${logs}/out.log</string>
  <key>StandardErrorPath</key><string>${logs}/err.log</string>${extra}
</dict>
</plist>
`;
}

async function admit(isDraining: boolean): Promise<Array<Job> | null> {
  try {
    const response = await retried("/drain", {
      body: { drain: isDraining, pid: process.pid },
      timeout: ioTimeout(10_000),
    });
    if (response.ok)
      return ((await response.json()) as { jobs: Array<Job> }).jobs;
    console.warn(
      `the running coordinator answered ${response.status} to a drain, so the deploy waits for its running jobs while it keeps starting new ones`,
    );
  } catch {
    return null;
  }
  return listed();
}

async function listed(): Promise<Array<Job>> {
  const response = await retried("/status", { timeout: ioTimeout(10_000) });
  return ((await response.json()) as { jobs: Array<Job> }).jobs;
}

function awaited(job: Job, now: number, waited: Set<number>): void {
  const ran = Math.round((now - (job.started ?? now)) / seconds(1));
  if (ran * seconds(1) > seconds(job.limit) + LIMIT_GRACE)
    throw new Error(
      `deploy stopped: job ${job.id} (${job.label}) on ${job.worker} is still running ${ran} s after it started, past its ${job.limit} s run limit; the coordinator admits jobs again`,
    );
  if (!waited.has(job.id))
    console.warn(
      `the deploy waits for job ${job.id} (${job.label}) on ${job.worker}, running ${ran} s of its ${job.limit} s run limit`,
    );
  waited.add(job.id);
}

const DRAIN_BOUND = 120;

function goOnAround(running: Array<Job>): void {
  const isOne = running.length === 1;
  console.warn(
    `the deploy stopped waiting after ${DRAIN_BOUND} s and goes on around ${running.length} running job${isOne ? "" : "s"}, which ${isOne ? "its worker re-adopts" : "their workers re-adopt"} after the restart: ${running.map(({ id, label, worker }) => `job ${id} (${label}) on ${worker}`).join(", ")}`,
  );
}

export async function drain(): Promise<void> {
  if (isPlanted("no-drain")) return;
  let jobs = await admit(true);
  if (jobs == null) return;
  const queued = jobs.filter(({ state }) => state === "queued");
  if (queued.length > 0)
    console.warn(
      `the deploy keeps ${queued.length} queued job${queued.length === 1 ? "" : "s"} queued: ${queued.map(({ id, label }) => `job ${id} (${label})`).join(", ")}`,
    );
  const waited = new Set<number>();
  const own = Number(process.env.NATIVIUM_SCHEDULER_JOB);
  const until = Date.now() + seconds(DRAIN_BOUND);
  for (;;) {
    const running = jobs.filter(
      ({ state, id, class: kind }) =>
        state !== "queued" &&
        (id !== own || kind !== "gate" || isPlanted("no-self-exempt")),
    );
    if (running.length === 0) return;
    const now = Date.now();
    if (now >= until && !isPlanted("drain-unbounded")) {
      goOnAround(running);
      return;
    }
    for (const job of running) awaited(job, now, waited);
    await delay(seconds(2));
    jobs = await listed();
  }
}

type Built = { dir: string; digest: string };

export type Target = {
  name: string;
  wanted: string;
  read: () => string;
  stage: () => void;
  save: () => void;
  apply: () => void;
  restore: () => void;
};

const STATE = path.join(home, ".cache", "nativium", "scheduler");
const CANARY_WAIT = seconds(300);
const HOLD_WAIT = seconds(150);

export function backupLedger(state: string): void {
  refuseLiveLedger(state);
  const file = path.join(state, "ledger.db");
  if (!existsSync(file)) return;
  rmSync(`${file}.before-deploy`, { force: true });
  const db = new DatabaseSync(file);
  try {
    db.prepare("VACUUM INTO ?").run(`${file}.before-deploy`);
  } finally {
    db.close();
  }
}

function columnsOf(
  db: DatabaseSync,
  table: string,
  skipped: Array<string> = [],
): string {
  const names = (key: string): Array<string> =>
    (
      db.prepare(`PRAGMA ${key}.table_info(${table})`).all() as Array<{
        name: string;
      }>
    ).map(({ name }) => name);
  const kept = new Set(names("current"));
  return names("main")
    .filter((name) => kept.has(name) && !skipped.includes(name))
    .map((name) => `"${name}"`)
    .join(", ");
}

function carryOver(file: string, current: string): void {
  const db = new DatabaseSync(file);
  try {
    db.prepare("ATTACH DATABASE ? AS current").run(current);
    const jobs = columnsOf(db, "jobs");
    const runs = columnsOf(db, "jobs", ["id", "spec"]);
    const chunks = columnsOf(db, "chunks");
    const heads = columnsOf(db, "heads");
    const carried = "(SELECT id FROM carried)";
    const statements = [
      "BEGIN IMMEDIATE",
      "CREATE TEMP TABLE carried AS SELECT later.id FROM current.jobs AS later LEFT JOIN main.jobs AS kept ON kept.id = later.id WHERE kept.id IS NULL OR later.state IS NOT kept.state OR later.attempt IS NOT kept.attempt OR later.size IS NOT kept.size OR later.ended IS NOT kept.ended OR later.worker IS NOT kept.worker",
      [
        "UPDATE main.jobs SET (",
        runs,
        ") = (SELECT ",
        runs,
        " FROM current.jobs AS later WHERE later.id = main.jobs.id) WHERE id IN ",
        carried,
      ].join(""),
      [
        "INSERT INTO main.jobs (",
        jobs,
        ") SELECT ",
        jobs,
        " FROM current.jobs WHERE id IN ",
        carried,
        " AND id NOT IN (SELECT id FROM main.jobs)",
      ].join(""),
      ["DELETE FROM main.chunks WHERE job IN ", carried].join(""),
      [
        "INSERT INTO main.chunks (",
        chunks,
        ") SELECT ",
        chunks,
        " FROM current.chunks WHERE job IN ",
        carried,
      ].join(""),
      [
        "INSERT OR IGNORE INTO main.heads (",
        heads,
        ") SELECT ",
        heads,
        " FROM current.heads",
      ].join(""),
      "DROP TABLE carried",
      "COMMIT",
    ];
    try {
      db.exec(statements.join(";\n"));
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      process.stderr.write(
        `the rollback carried no job over from ${current}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  } finally {
    db.close();
  }
}

export function restoreLedger(state: string): void {
  refuseLiveLedger(state);
  const file = path.join(state, "ledger.db");
  const backup = `${file}.before-deploy`;
  if (!existsSync(backup)) return;
  const rolledBack = `${file}.rolled-back`;
  const isCurrent = existsSync(file) && !isPlanted("restore-as-is");
  if (isCurrent) {
    rmSync(rolledBack, { force: true });
    const db = new DatabaseSync(file);
    try {
      db.prepare("VACUUM INTO ?").run(rolledBack);
    } finally {
      db.close();
    }
  }
  for (const suffix of ["-wal", "-shm"])
    rmSync(`${file}${suffix}`, { force: true });
  cpSync(backup, file);
  if (!isCurrent) return;
  carryOver(file, rolledBack);
  if (isPlanted("rolled-back-ledger-dropped")) rmSync(rolledBack);
}

type Worked = {
  name: string;
  host: string;
  online: boolean;
  seen: number;
  slots: number;
  dims: Record<string, string>;
  devices: Record<string, unknown>;
  quarantined: Record<string, string>;
};

async function workersOnline(): Promise<Array<Worked>> {
  const response = await retried("/status", { timeout: ioTimeout(10_000) });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `the coordinator's status answered ${response.status}: ${text.slice(0, 200)}`,
    );
  }
  const { workers } = (await response.json()) as { workers: Array<Worked> };
  return workers.filter(({ online }) => online);
}

function credential(): string {
  const given = process.env.NATIVIUM_SCHEDULER_GATE_CREDENTIAL;
  if (given != null && given !== "") return given;
  if (process.env.NATIVIUM_SCHEDULER_TEST_RUN != null)
    throw new Error(
      "a scheduler test run passes the gate's credential in NATIVIUM_SCHEDULER_GATE_CREDENTIAL",
    );
  return secret(GATE_CREDENTIAL);
}

const CANARY_LIMIT = 60;
const unchecked: Array<string> = [];

async function canaryState(
  id: number,
  worker: Worked,
  device: string | undefined,
): Promise<{
  state: string;
  why: string | null;
  started: number | null;
  leased: string | null;
  full: string | null;
}> {
  const jobs = (await listed()) as Array<Job & { why?: string | null }>;
  const job = jobs.find((listedJob) => listedJob.id === id);
  return {
    state: job?.state ?? "gone",
    why: job?.why ?? null,
    started: job?.started ?? null,
    leased: leasedBy(jobs, worker.name, device),
    full: fullOf(jobs, worker),
  };
}

export function leasedBy(
  jobs: Array<
    Pick<Job, "id" | "label" | "worker" | "state" | "canary" | "devices">
  >,
  worker: string,
  device: string | undefined,
): string | null {
  if (device == null || isPlanted("lease-not-excused")) return null;
  const holder = jobs.find(
    (job) =>
      job.worker === worker &&
      job.state !== "queued" &&
      job.canary !== true &&
      job.devices.includes(device),
  );
  return holder == null
    ? null
    : `${device} is leased by job ${holder.id} (${holder.label}), an agent's run, as a device down before the switch would be`;
}

export function fullOf(
  jobs: Array<Pick<Job, "id" | "label" | "worker" | "state" | "canary">>,
  { name, slots }: Pick<Worked, "name" | "slots">,
): string | null {
  if (isPlanted("busy-slot-not-excused")) return null;
  const held = jobs.filter(
    (job) =>
      job.worker === name && job.state === "running" && job.canary !== true,
  );
  return held.length < slots
    ? null
    : `all ${slots} slots of ${name} are held by ${held.map(({ id, label }) => `job ${id} (${label})`).join(", ")}, so no canary ran there`;
}

export function downBefore(
  before: Array<Worked>,
  worker: string,
  device: string | undefined,
): string | null {
  if (device == null) return null;
  if (isPlanted("device-canary-excused")) return "planted";
  const was = before.find(({ name }) => name === worker);
  if (was == null) return `${worker} was offline before the switch`;
  if (was.devices[device] == null)
    return `${worker} didn't offer ${device} before the switch`;
  const reason = was.quarantined[device];
  return reason == null
    ? null
    : `${device} was quarantined before the switch: ${reason}`;
}

function excused(name: string, why: string): null {
  if (!isPlanted("excuse-unlisted")) unchecked.push(name);
  console.warn(`deploy canary: ${why}`);
  return null;
}

async function stalled(
  name: string,
  id: number,
  {
    down,
    worker,
    device,
  }: { down: string | null; worker: Worked; device: string | undefined },
  queuedUntil: number,
): Promise<string | null | undefined> {
  const { state, why, started, leased, full } = await canaryState(
    id,
    worker,
    device,
  );
  if (state === "queued" && full != null && !isPlanted("full-worker-awaited"))
    return excused(
      name,
      `${name} (job ${id}) can't start: ${full}, so it doesn't count against the deploy`,
    );
  const now = Date.now();
  const excuse = down ?? leased ?? full;
  if (state === "queued" && now > queuedUntil) {
    const waiting = `didn't start within ${CANARY_WAIT / seconds(1)} s, waiting on ${why ?? "an unknown reason"}`;
    if (excuse == null) return `${name} (job ${id}) ${waiting}`;
    return excused(
      name,
      `${name} (job ${id}) ${waiting}; ${excuse}, so it doesn't count against the deploy`,
    );
  }
  if (started != null && now - started > seconds(CANARY_LIMIT) + LIMIT_GRACE)
    return `${name} (job ${id}) started ${Math.round((now - started) / seconds(1))} s ago and didn't end within its ${CANARY_LIMIT} s run limit`;
  return undefined;
}

async function withdraw(id: number): Promise<void> {
  if (isPlanted("overdue-canary-queued")) return;
  try {
    await call(`/jobs/${id}/client?release=1`, {
      method: "POST",
      timeout: ioTimeout(5000),
    });
  } catch {}
}

async function hasHoldPassed(worker: string, device: string): Promise<boolean> {
  const ended = Date.now();
  const deadline = ended + HOLD_WAIT;
  while (Date.now() < deadline && !isPlanted("held-canary-fails-at-once")) {
    await delay(seconds(1) / 4);
    try {
      const workers = await workersOnline();
      const now = workers.find(({ name }) => name === worker);
      if (now != null && now.seen > ended && now.quarantined[device] == null)
        return true;
    } catch {}
  }
  return false;
}

async function verdictOf(
  name: string,
  id: number,
  { exit, log }: { exit: string; log: string },
  { worker, device }: { worker: string; device: string | undefined },
): Promise<string | null> {
  if (exit !== "0") {
    console.warn(`deploy canary: ${name} (job ${id}) logged:\n${log.trim()}`);
    return `${name} (job ${id}) exited ${exit}: ${log.trim().split("\n").at(-1) ?? ""}`;
  }
  const [held] =
    /^scheduler: .* stays held back until it passes$/m.exec(log) ?? [];
  if (device != null && held != null && !isPlanted("held-canary-passes")) {
    if (!(await hasHoldPassed(worker, device)))
      return `${name} (job ${id}) exited 0 and left ${device} held back for ${HOLD_WAIT / seconds(1)} s: ${held}`;
    console.warn(
      `deploy canary: ${name} (job ${id}) left ${device} held back, and a later check freed it: ${held}`,
    );
  }
  if (!isPlanted("canary-unlogged"))
    console.warn(`deploy canary: ${name} ran as job ${id}, exit 0`);
  return null;
}

async function canaryRun(
  worker: Worked,
  klass: string,
  devices: Array<string>,
  before: Array<Worked> = [],
): Promise<string | null> {
  const name = `${worker.host} ${klass}${devices.length > 0 ? ` on ${devices.join(", ")}` : ""}`;
  const submitted = await call("/jobs", {
    body: {
      class: klass,
      label: `deploy canary ${klass}`,
      dims: worker.dims,
      devices,
      command: ["true"],
      memory: 50,
      limit: CANARY_LIMIT,
      wait:
        (isPlanted("canary-ends-first") ? 0.5 : 2) * (CANARY_WAIT / seconds(1)),
      canary: true,
      credential: credential(),
    },
    timeout: ioTimeout(10_000),
  });
  const answer = await submitted.text();
  if (!submitted.ok) return `${name}: refused (${answer.slice(0, 200)})`;
  const { id } = JSON.parse(answer) as { id: number };
  let log = "";
  const queuedUntil = Date.now() + CANARY_WAIT;
  for (;;) {
    const response = await retried(
      `/jobs/${id}/log?offset=${Buffer.byteLength(log)}`,
      { timeout: ioTimeout(60_000) },
    );
    log += await response.text();
    const exit = response.headers.get("x-exit");
    if (exit != null)
      return verdictOf(
        name,
        id,
        { exit, log },
        { worker: worker.name, device: devices[0] },
      );
    const verdict = await stalled(
      name,
      id,
      {
        down: downBefore(before, worker.name, devices[0]),
        worker,
        device: devices[0],
      },
      queuedUntil,
    );
    if (verdict !== undefined) {
      await withdraw(id);
      return verdict;
    }
    await delay(seconds(1) / 4);
  }
}

function statusFailure(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.startsWith("the coordinator's status")
    ? text
    : `the coordinator's status failed: ${text}`;
}

async function returned(
  expected: Array<string>,
): Promise<Array<Worked> | string> {
  const deadline = Date.now() + seconds(180);
  let workers: Array<Worked> = [];
  let missing = expected;
  let failure = "";
  while (missing.length > 0) {
    if (Date.now() > deadline)
      return failure === ""
        ? `${missing.join(", ")} didn't come back online within ${seconds(180) / seconds(1)} s`
        : failure;
    try {
      workers = await workersOnline();
      failure = "";
    } catch (error) {
      failure = statusFailure(error);
    }
    missing = expected.filter((name) =>
      workers.every((worker) => worker.name !== name),
    );
    if (missing.length > 0) await delay(seconds(2));
  }
  return workers.filter(({ name }) => expected.includes(name));
}

export async function canary(
  expected: Array<string>,
  before: Array<Worked> = [],
): Promise<Array<string>> {
  if (isPlanted("no-canary")) return [];
  const workers = await returned(expected);
  if (typeof workers === "string") return [workers];
  const own = Number(process.env.NATIVIUM_SCHEDULER_JOB);
  const jobs = await listed();
  const holder = jobs.find(({ id, state }) => id === own && state !== "queued");
  const runs: Array<Promise<string | null>> = [];
  for (const worker of workers) {
    if (
      holder?.worker === worker.name &&
      worker.slots <= 1 &&
      !isPlanted("canary-own-slot")
    ) {
      excused(
        `${worker.host} gate`,
        `${worker.host} gate is the deploy's own job ${own}, which holds its one slot and kept running through the switch`,
      );
      continue;
    }
    if (worker.dims.role === "gate") {
      runs.push(canaryRun(worker, "gate", []));
      continue;
    }
    for (const klass of ["background", "fast", "gate"])
      runs.push(canaryRun(worker, klass, []));
    const device = Object.keys(worker.devices).find(
      (name) => worker.quarantined[name] == null,
    );
    if (device != null)
      runs.push(canaryRun(worker, "device", [device], before));
  }
  const results = await Promise.all(runs);
  return results.filter((failed): failed is string => failed != null);
}

export function coordinatorTarget({ dir, digest }: Built): Target {
  const token = JSON.parse(
    existsSync(SETTINGS) ? readFileSync(SETTINGS, "utf8") : "{}",
  ) as { token?: string };
  const settings = {
    url: `http://127.0.0.1:${PORT}`,
    token: token.token ?? randomBytes(24).toString("hex"),
  };
  const logs = path.join(home, "Library", "Logs", "nativium-scheduler");
  const file = path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
  const text = plist(
    LABEL,
    [
      process.execPath,
      path.join(installed, "scripts", "scheduler", "coordinator.ts"),
      `--state=${path.join(home, ".cache", "nativium", "scheduler")}`,
      `--port=${PORT}`,
    ],
    logs,
    `\n  <key>WorkingDirectory</key><string>${installed}</string>`,
  );
  const stamp = path.join(installed, "INSTALLED");
  const next = `${installed}.next`;
  const previous = `${installed}.previous`;
  const saved = { plist: "" };
  return {
    name: "coordinator",
    wanted: digest,
    read: () =>
      existsSync(stamp) &&
      existsSync(file) &&
      readFileSync(file, "utf8") === text &&
      isLoaded(LABEL)
        ? readFileSync(stamp, "utf8")
        : "",
    stage: () => {
      rmSync(next, { recursive: true, force: true });
      mkdirSync(path.dirname(next), { recursive: true });
      run("cp", ["-R", dir, next]);
    },
    save: () => {
      rmSync(previous, { recursive: true, force: true });
      if (existsSync(installed)) run("cp", ["-R", installed, previous]);
      saved.plist = existsSync(file) ? readFileSync(file, "utf8") : "";
      backupLedger(STATE);
    },
    restore: () => {
      run("/bin/sh", ["-c", bootout(LABEL)]);
      restoreLedger(STATE);
      if (existsSync(previous)) {
        rmSync(installed, { recursive: true, force: true });
        run("mv", [previous, installed]);
      }
      if (saved.plist !== "") writeFileSync(file, saved.plist);
      run("/bin/sh", ["-c", reload(LABEL, file)]);
    },
    apply: () => {
      mkdirSync(path.dirname(SETTINGS), { recursive: true });
      writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`, {
        mode: 0o600,
      });
      secret(GATE_CREDENTIAL);
      mkdirSync(logs, { recursive: true });
      rmSync(installed, { recursive: true, force: true });
      run("mv", [next, installed]);
      writeFileSync(stamp, digest);
      writeFileSync(file, text);
      run("/bin/sh", ["-c", reload(LABEL, file)]);
    },
  };
}

function serve(): void {
  const served = run("tailscale", ["serve", "status"]);
  if (!served.includes(`:${TAILNET_PORT}`))
    run("tailscale", [
      "serve",
      "--bg",
      `--https=${TAILNET_PORT}`,
      `http://127.0.0.1:${PORT}`,
    ]);
}

function localTarget(
  digest: string,
  role: string,
  folder: string,
  args: Array<string>,
  tools: Array<string> = [],
): Target {
  const label = `dev.nativium.${folder}`;
  const logs = path.join(home, "Library", "Logs", `nativium-${folder}`);
  const file = path.join(home, "Library", "LaunchAgents", `${label}.plist`);
  const PATH = [
    path.dirname(process.execPath),
    path.join(home, ".vite-plus", "bin"),
    ...tools,
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(":");
  const host = os.hostname().split(".", 1)[0]?.toLowerCase() ?? "serok";
  const text = plist(
    label,
    [
      process.execPath,
      path.join(installed, "scripts", "scheduler", "worker.ts"),
      `--name=${host}-${role}`,
      `--host=${host}`,
      `--dims=os=darwin,host=${host},role=${role}`,
      "--slots=1",
      `--root=${path.join(home, ".cache", "nativium", folder)}`,
      ...args,
      "--deployed",
    ],
    logs,
    `\n  <key>WorkingDirectory</key><string>${installed}</string>\n  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${PATH}</string></dict>`,
  );
  const stamp = path.join(home, ".cache", "nativium", `${folder}.installed`);
  const wanted = `${digest} ${createHash("sha256").update(text).digest("hex")}`;
  const saved = { plist: "", stamp: "" };
  return {
    name: `${host}-${role}`,
    wanted,
    read: () =>
      existsSync(stamp) && isLoaded(label) ? readFileSync(stamp, "utf8") : "",
    stage: () => {},
    save: () => {
      saved.plist = existsSync(file) ? readFileSync(file, "utf8") : "";
      saved.stamp = existsSync(stamp) ? readFileSync(stamp, "utf8") : "";
    },
    apply: () => {
      mkdirSync(logs, { recursive: true });
      writeFileSync(file, text);
      run("/bin/sh", ["-c", reload(label, file)]);
      writeFileSync(stamp, wanted);
    },
    restore: () => {
      if (saved.plist === "") return;
      writeFileSync(file, saved.plist);
      run("/bin/sh", ["-c", reload(label, file)]);
      writeFileSync(stamp, saved.stamp);
    },
  };
}

export function localTargets(digest: string): Array<Target> {
  const checkouts = path.join(
    home,
    ".cache",
    "nativium",
    "build-worker",
    "checkouts",
  );
  const gate = localTarget(digest, "gate", "gate-driver", [
    `--gate-parts=${BATCH}=300`,
  ]);
  if (isPlanted("build-worker-by-hand")) return [gate];
  return [
    gate,
    localTarget(
      digest,
      "build",
      "build-worker",
      [
        "--capacity=11000",
        "--gate-parts=hosts=8000",
        "--gate-optional=hosts",
        `--checkouts=${checkouts}`,
        `--remote=${path.join(home, "nativium", "mirror.git")}`,
        `--profile=${path.join(home, ".config", "nativium", "build-worker-env.sh")}`,
        "--port-base=24000",
        "--hermes",
      ],
      [path.join(home, ".cargo", "bin")],
    ),
  ];
}

function ssh(host: string, command: string, input?: string): string {
  return run("ssh", [...SSH, host, command], input);
}

export function pinnedRuntime(
  version: string,
  resolve: (command: string) => string,
): string {
  if (isPlanted("unpinned-worker-runtime")) return "node";
  const runtime = resolve(
    `dir=$(mktemp -d) && cd "$dir" && echo ${version} > .node-version && node -p process.execPath; code=$?; cd / && rm -rf "$dir"; exit $code`,
  ).trim();
  if (!runtime.includes(`/${version}/`))
    throw new Error(
      `node there resolves to ${runtime}, not the pinned Node ${version}`,
    );
  return runtime;
}

function systemdUnit(program: string): string {
  return `[Unit]
Description=Nativium scheduler worker

[Service]
ExecStart=/bin/sh -c '. %h/.local/share/nativium/env.sh && exec ${program}'
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
}

function workerTarget(
  { dir, digest }: Built,
  host: string,
  {
    baseline,
    dims: extraDims,
    devices,
    parts,
    floor,
    extra,
  }: {
    baseline: number;
    dims: string;
    devices: string;
    parts: string;
    floor: number;
    extra: string;
  },
  version: string,
): Target {
  const system = ssh(host, "uname -s").trim();
  const os_ = system === "Darwin" ? "darwin" : "linux";
  const dims = [`os=${os_}`, `host=${host}`, extraDims]
    .filter(Boolean)
    .join(",");
  const remoteInstalled = ".local/share/nativium/scheduler";
  const settings = {
    url: tailnetUrl(),
    token: (JSON.parse(readFileSync(SETTINGS, "utf8")) as { token: string })
      .token,
  };
  const runtime = pinnedRuntime(version, (command) =>
    ssh(host, `. $HOME/.local/share/nativium/env.sh && (${command})`),
  );
  const program = `${runtime} $HOME/${remoteInstalled}/scripts/scheduler/worker.ts --name=${host} --host=${host} --dims=${dims} --baseline=${baseline} --devices=${devices} --gate-parts=${JSON.stringify(parts)} --agent-floor=${floor}${extra === "" ? "" : ` ${extra}`} --deployed${os_ === "darwin" ? ` --hermes --job-ssh=$HOME/${JOB_KEY}` : ` --device-unit=${EMULATOR_UNIT}`}`;
  if (os_ === "darwin") {
    ssh(
      host,
      `mkdir -p $(dirname ${JOB_LAUNCHER}) && cat > ${JOB_LAUNCHER}`,
      readFileSync(path.join(here, "job-launcher.sh"), "utf8"),
    );
    ssh(host, JOB_KEY_SETUP);
  }
  const service =
    os_ === "linux"
      ? systemdUnit(program.replaceAll("$HOME", "%h"))
      : plist(
          WORKER_LABEL,
          [
            "/bin/sh",
            "-c",
            `. $HOME/.local/share/nativium/env.sh && exec ${program}`,
          ],
          `/Users/${ssh(host, "id -un").trim()}/Library/Logs/nativium-worker`,
        );
  const stamp = createHash("sha256")
    .update(digest)
    .update(service)
    .update(JSON.stringify(settings))
    .digest("hex")
    .slice(0, 16);
  const next = `${remoteInstalled}.next`;
  const previous = `${remoteInstalled}.previous`;
  const unit =
    os_ === "linux"
      ? ".config/systemd/user/nativium-worker.service"
      : `Library/LaunchAgents/${WORKER_LABEL}.plist`;
  const saved = { service: "" };
  const restart = (): void => {
    ssh(
      host,
      os_ === "linux"
        ? "systemctl --user daemon-reload && systemctl --user enable -q nativium-worker && systemctl --user restart nativium-worker"
        : reload(WORKER_LABEL, unit),
    );
  };
  return {
    name: host,
    wanted: stamp,
    read: () =>
      ssh(
        host,
        `${os_ === "linux" ? "systemctl --user is-active -q nativium-worker" : `launchctl print gui/$(id -u)/${WORKER_LABEL} > /dev/null 2>&1`} && cat ${remoteInstalled}/INSTALLED 2>/dev/null || true`,
      ).trim(),
    stage: () => {
      ssh(host, `rm -rf ${next} && mkdir -p ${next}`);
      run("rsync", [
        "-a",
        "-e",
        `ssh ${SSH.join(" ")}`,
        `${dir}/`,
        `${host}:${next}/`,
      ]);
    },
    save: () => {
      ssh(
        host,
        `rm -rf ${previous} && { [ ! -d ${remoteInstalled} ] || cp -a ${remoteInstalled} ${previous}; }`,
      );
      saved.service = ssh(host, `cat ${unit} 2>/dev/null || true`);
    },
    restore: () => {
      ssh(
        host,
        `[ ! -d ${previous} ] || { rm -rf ${remoteInstalled} && mv ${previous} ${remoteInstalled}; }`,
      );
      if (saved.service !== "") ssh(host, `cat > ${unit}`, saved.service);
      restart();
    },
    apply: () => {
      ssh(host, `rm -rf ${remoteInstalled} && mv ${next} ${remoteInstalled}`);
      ssh(
        host,
        "mkdir -p .config/nativium && umask 077 && cat > .config/nativium/scheduler.json",
        JSON.stringify(settings),
      );
      ssh(
        host,
        `mkdir -p $(dirname ${unit}) Library/Logs/nativium-worker && cat > ${unit}`,
        service,
      );
      restart();
      ssh(host, `echo ${stamp} > ${remoteInstalled}/INSTALLED`);
    },
  };
}

async function applyAll(
  stale: Array<Target>,
  applied: Array<Target>,
): Promise<void> {
  for (const [index, target] of stale.entries()) {
    target.save();
    applied.push(target);
    target.apply();
    if (index === 0 && isPlanted("admit-early")) await admit(false);
  }
}

async function problemOf(
  targets: Array<Target>,
  online: Array<Worked>,
): Promise<string | null> {
  const wrong = targets.filter((target) => target.read() !== target.wanted);
  if (wrong.length > 0)
    return `it didn't verify: ${wrong.map((target) => `${target.name} reads ${target.read() || "nothing"}, not ${target.wanted}`).join("; ")}`;
  const failed = await canary(
    online.map(({ name }) => name),
    online,
  );
  return failed.length > 0 ? `the canary failed: ${failed.join("; ")}` : null;
}

export function rollBack(applied: Array<Target>): void {
  const order = isPlanted("restored-in-reverse")
    ? applied.toReversed()
    : applied;
  for (const target of order) target.restore();
}

export async function converge(
  targets: Array<Target>,
  digest: string,
): Promise<void> {
  const stale = targets.filter((target) => target.read() !== target.wanted);
  if (stale.length === 0) {
    console.warn(
      `scheduler already current (${digest}) on ${targets.map(({ name }) => name).join(", ")}`,
    );
    return;
  }
  for (const target of stale) target.stage();
  const online = await workersOnline();
  const applied: Array<Target> = [];
  let problem: string | null = null;
  try {
    await drain();
    try {
      await applyAll(stale, applied);
      problem = await problemOf(targets, online);
    } catch (error) {
      problem = `applying it failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (problem != null && !isPlanted("no-rollback")) rollBack(applied);
  } finally {
    await admit(false);
  }
  if (problem != null)
    throw new Error(
      isPlanted("no-rollback")
        ? `deploy of ${digest} failed: ${problem}`
        : `deploy of ${digest} rolled back to the previous bundle and ledger on ${applied.map(({ name }) => name).join(", ")}: ${problem}`,
    );
  console.warn(
    `scheduler deployed ${digest}, verified on ${targets.map((target) => `${target.name} (${target.wanted})`).join(", ")}`,
  );
  if (unchecked.length > 0)
    console.warn(
      `no canary checked ${unchecked.join(", ")}, so the next job there is the first on the new bundle`,
    );
}

async function deploy(): Promise<void> {
  const repo = path.join(here, "..", "..");
  execFileSync("git", ["-C", repo, "fetch", "-q", "origin", "main"], {
    stdio: "inherit",
  });
  const built = bundle(repo, "origin/main");
  const version = execFileSync(
    "git",
    ["-C", repo, "show", "origin/main:.node-version"],
    { encoding: "utf8" },
  ).trim();
  try {
    await converge(
      [
        coordinatorTarget(built),
        ...localTargets(built.digest),
        ...Object.entries(WORKERS).map(([host, options]) =>
          workerTarget(built, host, options, version),
        ),
      ],
      built.digest,
    );
    serve();
  } finally {
    rmSync(built.dir, { recursive: true, force: true });
  }
}

function failure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return code == null ? error.message : `${error.message} (${String(code)})`;
}

if (import.meta.main) {
  if (strictArgs({}, "node scripts/scheduler/install.ts") == null)
    process.exitCode = usageExit();
  else
    try {
      await deploy();
    } catch (error) {
      console.warn(`scheduler deploy failed: ${failure(error)}`);
      process.exitCode = 1;
    }
}
