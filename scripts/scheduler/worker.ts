#!/usr/bin/env node
import type { ExecFileOptions } from "node:child_process";
import { Buffer } from "node:buffer";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { makespan } from "#scripts/fast-plan";
import type { Phone } from "./devices.ts";
import type { JobSetup, Tier } from "./job-setup.ts";
import type { Kill } from "./kills.ts";
import type { Dispatched, Job } from "./ledger.ts";
import type { IoTimeout } from "./shared.ts";
import { cgroupMemory } from "./cgroups.ts";
import {
  adb,
  deviceMarker,
  isOk,
  parseOffers,
  parsePhones,
  phoneCheck,
  verify,
} from "./devices.ts";
import { setupPrint } from "./job-setup.ts";
import { capOf, cappedKill, capWarning, classifyKill } from "./kills.ts";
import { RUN_LIMITS } from "./limits.ts";
import { mountsUnder } from "./mounts.ts";
import {
  call,
  CLIENT_TTL,
  FENCE_BOUND,
  HEARTBEAT,
  heavyCapacity,
  INFRASTRUCTURE,
  ioTimeout,
  isPlanted,
  logLine,
  OUTAGE,
  quote,
  scale,
  seconds,
  settings,
  strictArgs,
  usageExit,
  writeWhole,
} from "./shared.ts";

type Local = {
  id: number;
  attempt: number;
  dir: string;
  pid: number;
  leader?: string | null;
  unit: string;
  offset: number;
  isStopping: boolean;
  stopped?: number | null;
  reaped?: number | null;
  held?: string | null;
  heldAt?: number;
  isFenced: boolean;
  isAdopted?: boolean;
  isTimedOut: boolean;
  isCleaned: boolean;
  exit: number | null;
  started: number;
  limit: number;
  limitWhy?: string;
  regrant?: "pending" | "asked" | null;
  label: keyof typeof RUN_LIMITS;
  peak: number;
  live?: number;
  devices: Array<string>;
  checkout: string | null;
  memory: number;
  overSince: number | null;
  capped: boolean;
  warned: boolean;
  killed: boolean;
  cpu: number;
  load: number | null;
  ports: number | null;
  recovered: number;
  commit: string | null;
  services?: Record<string, string | null>;
  isPlanned?: boolean;
};

type Member = { pid: number; start: string };

type Launched = Pick<Local, "dir" | "pid" | "leader" | "started">;

type Held = { lines: Array<string>; reason: string; job?: number };

const home = os.homedir();
const { values } =
  strictArgs(
    {
      options: {
        name: { type: "string", default: os.hostname() },
        host: { type: "string", default: os.hostname() },
        dims: { type: "string", default: `os=${process.platform}` },
        slots: { type: "string", default: "" },
        "port-base": { type: "string", default: "20000" },
        root: {
          type: "string",
          default: path.join(home, ".cache", "nativium", "scheduler-worker"),
        },
        checkouts: {
          type: "string",
          default: path.join(home, "nativium", "checkouts"),
        },
        mirror: {
          type: "string",
          default: path.join(home, "nativium", "mirror.git"),
        },
        remote: { type: "string" },
        profile: {
          type: "string",
          default: path.join(home, ".local", "share", "nativium", "env.sh"),
        },
        "toolchain-extra": { type: "string", default: "" },
        devices: { type: "string", default: "" },
        "device-unit": { type: "string", default: "" },
        "emulator-tmp": { type: "string", default: "" },
        capacity: { type: "string", default: "" },
        baseline: { type: "string", default: "0" },
        cpus: { type: "string", default: "" },
        "jobs-slice": { type: "string", default: "" },
        "jobs-memory": { type: "string", default: "" },
        phones: {
          type: "string",
          default: path.join(home, ".config", "nativium", "phones.json"),
        },
        "gate-parts": { type: "string", default: "" },
        "gate-optional": { type: "string", default: "" },
        "agent-floor": { type: "string", default: "0" },
        "job-ssh": { type: "string", default: "" },
        hermes: { type: "boolean", default: false },
        deployed: { type: "boolean", default: false },
        "check-devices": { type: "boolean", default: false },
        harness: { type: "boolean", default: false },
        supervisor: {
          type: "string",
          default: process.platform === "linux" ? "systemd" : "group",
        },
      },
    },
    "node scripts/scheduler/worker.ts",
  ) ?? process.exit(usageExit());
const { name, host } = values;
if (values.harness && process.env.NATIVIUM_SCHEDULER_TEST_RUN == null)
  throw new Error(
    "worker: --harness is for the scheduler's own tests, which mark the worker with NATIVIUM_SCHEDULER_TEST_RUN",
  );
const MIN_AGENT_SLOTS = 3;
const CORES_PER_AGENT = 6;
const CAPACITY_MARGIN = 2048;
const SLICE_HEADROOM = 1024;
const parts: Array<Record<string, number>> = [];
const groups = values["gate-parts"].split(",").filter(Boolean);
for (const group of groups) {
  const alternatives: Record<string, number> = {};
  for (const entry of group.split("/")) {
    const at = entry.lastIndexOf("=");
    if (at > 0) alternatives[entry.slice(0, at)] = Number(entry.slice(at + 1));
  }
  parts.push(alternatives);
}
const dims = Object.fromEntries(
  values.dims
    .split(",")
    .filter(Boolean)
    .map((pair) => pair.split("=", 2) as [string, string]),
);
const cpus =
  values.cpus === "" ? os.availableParallelism() : Number(values.cpus);
const slots =
  values.slots === "" && !isPlanted("fixed-slots")
    ? parts.length +
      Math.max(MIN_AGENT_SLOTS, Math.floor(cpus / CORES_PER_AGENT))
    : Number(values.slots || "3");
const hostBaseline = isPlanted("capacity-ignores-baseline")
  ? 0
  : Number(values.baseline);
const capacity =
  values.capacity !== ""
    ? Number(values.capacity)
    : hostBaseline > 0
      ? Math.floor(os.totalmem() / 2 ** 20) - hostBaseline - CAPACITY_MARGIN
      : heavyCapacity();
const sliceMemory =
  values["jobs-memory"] !== ""
    ? Number(values["jobs-memory"])
    : hostBaseline > 0
      ? capacity + SLICE_HEADROOM
      : 0;
const phones: Record<string, Phone> = existsSync(values.phones)
  ? parsePhones(readFileSync(values.phones, "utf8"))
  : {};
const offers = {
  ...parseOffers(values.devices),
  ...Object.fromEntries(
    Object.entries(phones).map(([device, { platform }]) => [
      device,
      { platform, count: 1 },
    ]),
  ),
};
const phoneIds = new Set(Object.values(phones).map(({ id }) => id));
const quarantined = path.join(values.root, "quarantined.json");
const quarantine = new Map<string, Held>(
  existsSync(quarantined)
    ? (JSON.parse(readFileSync(quarantined, "utf8")) as Array<[string, Held]>)
    : [],
);
const jobs = path.join(values.root, "jobs");
const TMP_ROOT = process.platform === "darwin" ? "/private/tmp" : "/var/tmp";
const TMP_PREFIX = `nvj-${createHash("sha256").update(jobs).digest("hex").slice(0, 6)}-`;

function detach(point: string): void {
  if (process.platform === "darwin") {
    spawnSync("hdiutil", ["detach", "-force", point], {
      stdio: "ignore",
      timeout: 30_000,
    });
    return;
  }
  const unmounted = spawnSync("umount", [point], {
    stdio: "ignore",
    timeout: 30_000,
  });
  if (unmounted.status !== 0)
    spawnSync("fusermount", ["-u", point], {
      stdio: "ignore",
      timeout: 30_000,
    });
}

function removeTree(target: string): void {
  if (!isPlanted("no-detach"))
    for (const point of mountsUnder(target)) detach(point);
  try {
    rmSync(target, { recursive: true, force: true });
  } catch (error) {
    if (isPlanted("cleanup-throws")) throw error;
    logLine(`worker: couldn't remove ${target}, so it stays: ${String(error)}`);
  }
}

function tmpOf(key: string): string {
  return isPlanted("long-tmpdir")
    ? path.join(jobs, key, "tmp")
    : path.join(TMP_ROOT, `${TMP_PREFIX}${key}`);
}
const pidFile = path.join(values.root, "worker.pid");
const RESTART_GRACE = seconds(30);
const isSystemd = values.supervisor === "systemd";
const jobsSlice =
  isSystemd && !isPlanted("no-jobs-slice") ? values["jobs-slice"] : "";
const EFFECTIVE_ENV = `const { createHash } = require("node:crypto");
const [sources, dropped] = process.argv.slice(1);
const drop = new Set(dropped.split(","));
const tmp = process.env.TMPDIR ?? "";
const report = process.env.NATIVIUM_JOB_REPORT ?? "";
const dir = report.slice(0, report.lastIndexOf("/"));
const kept = [];
for (const [key, value] of Object.entries(process.env)) {
  if (drop.has(key)) continue;
  let normalized = tmp === "" ? value : value.replaceAll(tmp, "<tmp>");
  if (dir !== "") normalized = normalized.replaceAll(dir, "<job>");
  kept.push([key, normalized]);
}
kept.sort(([a], [b]) => (a < b ? -1 : 1));
process.stdout.write(createHash("sha256").update(JSON.stringify([sources, kept])).digest("hex").slice(0, 16));`;
const GATE_TIER = { weight: 100, nice: 0 };
const AGENT_TIER = { weight: 50, nice: 5 };
const STOP_GRACE = seconds(20);

const SETUP: JobSetup = {
  tmp: tmpOf("<id>-<attempt>"),
  tmpMode: 0o700,
  supervisor: values.supervisor,
  slice: jobsSlice,
  sliceMemory,
  swap: 0,
  killMode: isPlanted("process-tree") ? "process" : "control-group",
  stopGrace: STOP_GRACE,
  cap: capOf(1000),
  tiers: isPlanted("no-gate-priority")
    ? {
        gate: GATE_TIER,
        fast: GATE_TIER,
        device: GATE_TIER,
        background: GATE_TIER,
      }
    : {
        gate: GATE_TIER,
        fast: AGENT_TIER,
        device: AGENT_TIER,
        background: { weight: 10, nice: 10 },
      },
  head: [
    `[ -f ${quote(values.profile)} ] && . ${quote(values.profile)}`,
    `infra() { echo "infrastructure failure: $1"; exit 75; }`,
  ],
  nodeCheck: isPlanted("unchecked-node")
    ? ""
    : `[ ! -f .node-version ] || [ "$(node -p process.versions.node 2>/dev/null)" = "$(cat .node-version)" ] || infra "node on PATH ($(command -v node)) is $(node -p process.versions.node 2>/dev/null || echo missing), but .node-version pins $(cat .node-version)"`,
  launcher: launcher(),
  jobLauncher: readFileSync(
    path.join(import.meta.dirname, "job-launcher.sh"),
    "utf8",
  ),
  hash: EFFECTIVE_ENV,
};
const JOB_SETUP = setupPrint(SETUP);
if (jobsSlice !== "")
  execFileSync(
    "systemctl",
    [
      "--user",
      "set-property",
      "--runtime",
      jobsSlice,
      `MemoryMax=${SETUP.sliceMemory > 0 ? `${SETUP.sliceMemory}M` : "infinity"}`,
      `MemorySwapMax=${SETUP.swap}`,
    ],
    bounded(25_000),
  );
const PER_JOB_ENV = [
  ...(isPlanted("job-env-per-job") ? [] : ["NATIVIUM_SCHEDULER_JOB"]),
  ...(isPlanted("class-in-job-env") ? [] : ["NATIVIUM_SCHEDULER_CLASS"]),
  "NATIVIUM_JOB_ENV",
  "NATIVIUM_JOB_MEMORY_MB",
  "NATIVIUM_JOB_WORKERS",
  ...(isPlanted("fit-in-job-env") ? [] : ["NATIVIUM_JOB_FIT"]),
  "NATIVIUM_JOB_REGRANT",
  "NATIVIUM_SCHEDULER_PORTS",
  "NATIVIUM_SCHEDULER_DEVICES",
  "PWD",
  "OLDPWD",
  "SHLVL",
  "_",
];
const UPLOAD = 256 * 1024;
const locals = new Map<string, Local>();
const link = { contact: Date.now(), isConnected: false };
const machine: { toolchain: Record<string, string> } = { toolchain: {} };
const execute = promisify(execFile);

async function run(
  command: string,
  args: Array<string>,
  { input, ...options }: ExecFileOptions & { input?: string },
): Promise<{ stdout: string; stderr: string }> {
  const answer = execute(command, args, { ...options, encoding: "utf8" });
  const { stdin, stdout } = answer.child;
  if (input != null) stdin?.on("error", () => {}).end(input);
  const output = await answer;
  if (stdout?.readableEnded !== true && !isPlanted("cut-as-whole"))
    throw new Error(
      `${command} timed out before its output ended, so its answer is cut off`,
    );
  return output;
}

const PROBES = {
  node: "node --version",
  rust: `{ rustup toolchain list 2>/dev/null | awk '{ sub(/-.*/, "", $1); print $1 }'; rustc --version 2>/dev/null | awk '{ print $2 }'; } | sort -u | tr '
' ' '`,
  updates: `if command -v softwareupdate >/dev/null; then softwareupdate --schedule 2>/dev/null | tr '
' ' '; else for unit in dnf-automatic.timer dnf5-automatic.timer unattended-upgrades.service; do echo "$unit $(systemctl is-enabled $unit 2>/dev/null || echo absent)"; done | tr '
' ' '; fi`,
  xcode: String.raw`xcodebuild -version 2>/dev/null | head -2 | tr '\n' ' '`,
  runtimes: String.raw`xcrun simctl list runtimes 2>/dev/null | awk '/^iOS/ { print $2 }' | tr '\n' ' '`,
};

function listing(dir: string, depth: number): Array<string> {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).toSorted((a, b) => a.localeCompare(b));
  if (depth === 1) return names;
  return names.flatMap((name) =>
    listing(path.join(dir, name), depth - 1).map((rest) => `${name}/${rest}`),
  );
}

async function probe(): Promise<void> {
  const sdk = [
    process.env.ANDROID_HOME,
    path.join(home, "Library", "Android", "sdk"),
    path.join(home, ".local", "share", "nativium", "android-sdk"),
  ].find((dir) => dir != null && existsSync(dir));
  const found: Record<string, string> = {};
  if (sdk != null) {
    found.ndk = listing(path.join(sdk, "ndk"), 1).join(" ");
    found.images = listing(path.join(sdk, "system-images"), 3).join(" ");
  }
  for (const [key, command] of Object.entries(PROBES)) {
    try {
      const { stdout } = await run(
        "/bin/sh",
        [
          "-c",
          `[ -f ${quote(values.profile)} ] && . ${quote(values.profile)}; ${command}`,
        ],
        { timeout: 30_000 },
      );
      found[key] = stdout.trim();
    } catch {}
  }
  const extra = values["toolchain-extra"].split(",");
  for (const pair of extra) {
    const [key = "", value = ""] = pair.split("=", 2);
    if (key !== "") found[key] = value;
  }
  machine.toolchain = Object.fromEntries(
    Object.entries(found).filter(([, value]) => value !== ""),
  );
}

function level(): number {
  if (process.platform !== "darwin") return 100;
  try {
    return Number(
      execFileSync("sysctl", ["-n", "kern.memorystatus_level"], {
        encoding: "utf8",
      }),
    );
  } catch {
    return 100;
  }
}

function checkoutLines(
  job: Job,
  checkout: string,
  commit: string,
): Array<string> {
  const dir = path.join(values.checkouts, checkout);
  const leftovers = isPlanted("checkout-leftovers")
    ? ""
    : " && git ls-files -oz --exclude-standard --directory | xargs -0 rm -rf --";
  return [
    `mkdir -p ${quote(values.checkouts)}`,
    `[ -d ${quote(path.join(dir, ".git"))} ] || git init -q ${quote(dir)} || infra "creating the checkout ${dir} on ${host} failed; check the disk there (df -h)"`,
    `cd ${quote(dir)} || infra "no checkout at ${dir} on ${host}"`,
    `git fetch -q ${quote(values.mirror)} refs/snapshots/${commit} && git checkout -qf ${commit} && git clean -fdq${leftovers} || infra "checking out ${commit} in ${dir} on ${host} failed for job ${job.id}; check the disk there (df -h) and that the client pushed the snapshot"`,
    `[ ! -f package.json ] || pnpm install --frozen-lockfile > /dev/null || exit $?`,
    ...(values.hermes && !isPlanted("hermes")
      ? [
          `[ ! -f scripts/hermes.ts ] || node --input-type=module -e "const { installHermes } = await import('./scripts/hermes.ts'); installHermes();" || infra "installing Hermes in ${dir} on ${host} failed; build this tree's Hermes there with pnpm hermes"`,
        ]
      : []),
  ];
}

function treeLines(job: Job): Array<string> {
  if (job.tree == null) return [];
  const check = isPlanted("tree-check")
    ? []
    : [
        `[ "$tree" = ${job.tree} ] || infra "the checkout on ${host} has tree $tree, not the requested ${job.tree}"`,
      ];
  return [
    `index=$(mktemp) && cp ${isPlanted("plain-index-copy") ? "" : "-p "}"$(git rev-parse --git-path index)" "$index" && tree=$(GIT_INDEX_FILE=$index git add -A && GIT_INDEX_FILE=$index git write-tree) && rm -f "$index"`,
    ...check,
    `echo "scheduler: tested tree $tree on ${host}"`,
  ];
}

const PORT_BLOCK = 20;
const PORT_BLOCKS = 100;

function arePortsFree(first: number): boolean {
  const code = `const net = require("node:net"); const first = Number(process.argv[1]); let left = ${PORT_BLOCK}; const servers = []; for (let port = first; port < first + ${PORT_BLOCK}; port += 1) { const server = net.createServer(); servers.push(server); server.once("error", () => process.exit(1)); server.listen(port, () => { left -= 1; if (left === 0) { for (const each of servers) each.close(); process.exit(0); } }); }`;
  try {
    execFileSync(process.execPath, ["-e", code, String(first)], {
      stdio: "ignore",
      timeout: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

function portBlock(): number | null {
  const base = Number(values["port-base"]);
  if (isPlanted("fixed-ports")) return base;
  const taken = new Set<number>();
  for (const local of locals.values())
    if (local.ports != null) taken.add(local.ports);
  for (let index = 0; index < PORT_BLOCKS; index += 1) {
    const first = base + index * PORT_BLOCK;
    if (!taken.has(first) && arePortsFree(first)) return first;
  }
  return null;
}

function jobEnvironment(
  job: Dispatched,
  dir: string,
  ports: number | null,
): Record<string, string> {
  return {
    ...job.env,
    NATIVIUM_SCHEDULER_JOB: String(job.id),
    NATIVIUM_JOB_MEMORY_MB: String(job.memory),
    ...(job.given != null && { NATIVIUM_JOB_WORKERS: String(job.given) }),
    ...(job.fit != null && { NATIVIUM_JOB_FIT: job.fit }),
    ...(isRegranted(job) && {
      NATIVIUM_JOB_REGRANT: path.join(dir, "regrant"),
    }),
    NATIVIUM_SCHEDULER_CLASS: isPlanted("class-env")
      ? (job.env.NATIVIUM_SCHEDULER_CLASS ?? job.class)
      : job.class,
    NATIVIUM_SCHEDULER_ADMITTED: "1",
    ...(!isPlanted("no-job-tmpdir") && {
      TMPDIR: tmpOf(`${job.id}-${job.attempt}`),
    }),
    NATIVIUM_JOB_CLEANUP: path.join(dir, "cleanup"),
    NATIVIUM_JOB_DEVICES: path.join(dir, "devices"),
    NATIVIUM_JOB_REPORT: path.join(dir, "report"),
    NATIVIUM_SCHEDULER_DEVICES: job.devices.join(" "),
    NATIVIUM_SCHEDULER_PORTS:
      ports == null ? "" : `${ports}-${ports + PORT_BLOCK - 1}`,
    ...(values.harness && !isPlanted("harness-env") && harnessEnvironment()),
  };
}

function isRegranted(job: Dispatched): boolean {
  return (
    (job.class === "gate" || job.class === "fast") &&
    job.fit != null &&
    job.given != null
  );
}

function harnessEnvironment(): Record<string, string> {
  const { url, token } = settings();
  return {
    NATIVIUM_SCHEDULER_TEST_RUN: process.env.NATIVIUM_SCHEDULER_TEST_RUN ?? "1",
    NATIVIUM_SCHEDULER_URL: url,
    NATIVIUM_SCHEDULER_TOKEN: token,
  };
}

function tierOf(job: Job): Tier {
  return SETUP.tiers[job.class];
}

function environmentLines(
  job: Dispatched,
  dir: string,
  ports: number | null,
): Array<string> {
  const environment = Object.entries(jobEnvironment(job, dir, ports));
  return [
    ...environment.map(([key, value]) => `export ${key}=${quote(value)}`),
    isPlanted("job-env-sources")
      ? `NATIVIUM_JOB_ENV=${JOB_SETUP}`
      : `NATIVIUM_JOB_ENV=$(${quote(process.execPath)} -e ${quote(EFFECTIVE_ENV)} ${JOB_SETUP} ${PER_JOB_ENV.join(",")}) || infra "can't hash job ${job.id}'s environment"`,
    "export NATIVIUM_JOB_ENV",
    SETUP.nodeCheck,
  ];
}

function script(job: Dispatched, dir: string, ports: number | null): string {
  const base = Number(values["port-base"]);
  const lines = [...SETUP.head];
  for (const device of job.devices) {
    const phone = phones[device];
    if (phone != null) lines.push(phoneCheck(device, phone, host));
  }
  if (ports == null)
    lines.push(
      `infra ${quote(`no block of ${PORT_BLOCK} free ports is left from ${base} to ${base + PORT_BLOCKS * PORT_BLOCK - 1} on ${host} for job ${job.id}`)}`,
    );
  if (job.checkout != null && job.commit != null)
    lines.push(...checkoutLines(job, job.checkout, job.commit));
  lines.push(...treeLines(job), ...environmentLines(job, dir, ports));
  const niceness = isSystemd ? job.nice : Math.max(job.nice, tierOf(job).nice);
  const nice = niceness > 0 ? `nice -n ${niceness} ` : "";
  const command = job.command.map((part) => quote(part)).join(" ");
  lines.push(`exec ${nice}${command}`);
  return `${lines.join("\n")}\n`;
}

function recordWait(bound: number): string {
  if (isPlanted("launch-before-record")) return "";
  const limit = isPlanted("unbounded-record-wait")
    ? ""
    : `  [ $(($(date +%s) - launched)) -le ${bound} ] || exit 75\n`;
  const own = isSystemd
    ? String.raw`"\"unit\":\"$1\""`
    : String.raw`"\"pid\":$$,"`;
  const check = isPlanted("any-record-starts")
    ? ""
    : `case "$(cat local.json)" in *${own}*) ;; *) exit 75 ;; esac\n`;
  return `launched=$(date +%s)\nuntil [ -e local.json ]; do\n  [ -e launch.sh ] || exit 75\n${limit}  has_worker || [ -e local.json ] || exit 75\n  sleep 0.05\ndone\n${check}`;
}

function workerCheck(): string {
  const file = quote(pidFile);
  const missing = isPlanted("no-pid-as-alive") ? 0 : 1;
  return `has_worker() {\n  worker=$(cat ${file} 2>/dev/null)\n  case $worker in "" | *[!0-9]*) return ${missing} ;; esac\n  kill -0 "$worker" 2>/dev/null\n}\n`;
}

function sweep(pause: number): string {
  if (isPlanted("no-hard-stop")) return "";
  const all = process.platform === "darwin" ? "-a " : "";
  const isTrusting = isPlanted("no-answer-as-alone");
  const alone = isTrusting
    ? "! grep -qvx $$ members"
    : '[ "$(cat members)" = $$ ]';
  const bound = isPlanted("unbounded-pgrep")
    ? ""
    : "perl -e 'alarm shift; exec @ARGV' 5 ";
  return `is_alone() {\n  ${bound}pgrep ${all}-g $$ > members 2>/dev/null\n  ${alone}\n}\nwhile [ -n "$stopping" ] && [ $(($(date +%s) - stopping)) -le ${Math.ceil(STOP_GRACE / 1000)} ] && ! is_alone; do sleep ${pause}; done\n${isTrusting ? "is_alone || " : ""}kill -KILL 0\n`;
}

function launcher(): string {
  const pause = Math.max(0.05, scale);
  const grace = isPlanted("no-restart-grace")
    ? -1
    : Math.ceil(RESTART_GRACE / 1000);
  const watch = isPlanted("unbound")
    ? ""
    : isPlanted("counted-restart-grace")
      ? `  if has_worker; then missed=0; else missed=$((missed + 1)); [ $missed -gt ${Math.ceil(RESTART_GRACE / 1000 / pause)} ] && kill -KILL 0; fi\n`
      : `  now=$(date +%s); if has_worker; then ${isPlanted("one-restart-grace") ? ":" : "alive=$now"}; elif [ $((now - alive)) -gt ${grace} ]; then kill -KILL 0; fi\n`;
  const unsupervised = Math.ceil(FENCE_BOUND / 2 / 1000);
  const orphan = isPlanted("no-orphan-watch")
    ? ""
    : `  now=$(date +%s); seen=$(cat supervised 2>/dev/null); ${isPlanted("stamp-read-empty") ? "" : '[ -n "$seen" ] || seen=$last; last=$seen; '}if [ $((now - seen)) -gt ${unsupervised} ]; then echo "scheduler: no worker supervised this job for $((now - seen)) s, past half the ${Math.round(FENCE_BOUND / 1000)} s the coordinator holds its retry, so it stopped its own processes" >> log; kill -KILL 0; fi\n`;
  const isHeld = !isSystemd && !isPlanted("unheld-group");
  const hold = isHeld ? `trap 'stopping=\${stopping:-$(date +%s)}' TERM\n` : "";
  return `${workerCheck()}${hold}${recordWait(unsupervised)}sh -c 'sh run.sh; status=$?; times > times; exit $status' &\njob=$!\nmissed=0\nalive=$(date +%s)\nlast=$alive\nwhile kill -0 $job 2>/dev/null; do\n${watch}${orphan}  sleep ${pause}\ndone\nwait $job\necho $? > exit.tmp && mv exit.tmp exit\n${isHeld ? sweep(pause) : ""}`;
}

function baseEnvironment(): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const key of ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "PATH"]) {
    const value = process.env[key];
    if (value != null) kept[key] = value;
  }
  return kept;
}

function launch(
  dir: string,
  unit: string,
  memory: number,
  weight: number,
): number {
  const log = path.join(dir, "log");
  if (isSystemd) {
    const explicit = isPlanted("inherit-env")
      ? []
      : [
          "/usr/bin/env",
          "-i",
          ...Object.entries(baseEnvironment()).map(
            ([variable, value]) => `${variable}=${value}`,
          ),
        ];
    const cap =
      memory > 0 &&
      !isPlanted("no-memory-cap") &&
      (jobsSlice === "" || isPlanted("slice-job-cap"))
        ? [
            `--property=MemoryMax=${capOf(memory)}M`,
            `--property=MemorySwapMax=${SETUP.swap}`,
          ]
        : [];
    const args = [
      "--user",
      "--quiet",
      `--unit=${unit}`,
      ...(jobsSlice === "" ? [] : [`--slice=${jobsSlice}`]),
      `--property=CPUWeight=${weight}`,
      `--property=KillMode=${SETUP.killMode}`,
      `--property=TimeoutStopSec=${SETUP.stopGrace}ms`,
      `--property=StandardOutput=append:${log}`,
      `--property=StandardError=append:${log}`,
      `--working-directory=${dir}`,
      ...cap,
      ...explicit,
      "/bin/sh",
      "launch.sh",
      unit,
    ];
    execFileSync("systemd-run", args, bounded(60_000));
    return 0;
  }
  if (values["job-ssh"] !== "" && !isPlanted("no-job-ssh"))
    return launchOverSsh(dir, unit);
  const fd = openSync(log, "a");
  const child = spawn("/bin/sh", ["launch.sh", unit], {
    cwd: dir,
    detached: true,
    stdio: ["ignore", fd, fd],
    env: isPlanted("inherit-env") ? process.env : baseEnvironment(),
  });
  closeSync(fd);
  child.on("error", () => {});
  child.unref();
  return child.pid ?? 0;
}

function launchOverSsh(dir: string, unit: string): number {
  const key = values["job-ssh"];
  const pidFile = path.join(dir, "launch.pid");
  const environment = Object.entries(baseEnvironment()).map(
    ([variable, value]) => quote(`${variable}=${value}`),
  );
  writeFileSync(
    path.join(dir, "start.sh"),
    `${isPlanted("late-login") ? "until [ -e local.json ]; do [ -e start.sh ] || exit; sleep 0.02; done\n" : ""}echo $$ > launch.pid\nexec /usr/bin/env -i ${environment.join(" ")} /bin/sh launch.sh ${quote(unit)} >> log 2>&1 < /dev/null\n`,
  );
  const remote = `start ${dir}`;
  const [command, args] = isPlanted("local-login")
    ? ["/bin/sh", ["start.sh"]]
    : [
        "/usr/bin/ssh",
        [
          "-T",
          "-i",
          key,
          "-o",
          "BatchMode=yes",
          "-o",
          "IdentitiesOnly=yes",
          "-o",
          `UserKnownHostsFile=${key}.known_hosts`,
          "localhost",
          remote,
        ],
      ];
  const child = spawn(command, args, {
    cwd: dir,
    detached: true,
    stdio: ["ignore", "ignore", openSync(path.join(dir, "ssh.log"), "a")],
    env: baseEnvironment(),
  });
  child.on("error", () => {});
  child.unref();
  const deadline = Date.now() + seconds(10);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let pid = 0;
  while (pid === 0 && Date.now() < deadline) {
    Atomics.wait(pause, 0, 0, 20);
    if (existsSync(pidFile)) pid = Number(readFileSync(pidFile, "utf8").trim());
  }
  if (pid === 0)
    writeFileSync(
      path.join(dir, "log"),
      `infrastructure failure: ssh to localhost with ${key} didn't start the job on ${host}: ${existsSync(path.join(dir, "ssh.log")) ? readFileSync(path.join(dir, "ssh.log"), "utf8").trim() : "no output"}; check ssh -i ${key} localhost true there\n`,
      { flag: "a" },
    );
  return pid;
}

function record(local: Local): void {
  const {
    pid,
    unit,
    leader = null,
    started,
    devices,
    memory,
    checkout,
    ports,
  } = local;
  writeWhole(
    path.join(local.dir, "launch.json"),
    JSON.stringify({
      pid,
      unit,
      leader,
      started,
      devices,
      memory,
      checkout,
      ports,
    }),
  );
  save(local);
}

function start(job: Dispatched): void {
  const key = `${job.id}-${job.attempt}`;
  const dir = path.join(jobs, key);
  mkdirSync(dir, { recursive: true });
  removeTree(tmpOf(key));
  mkdirSync(tmpOf(key), { recursive: true, mode: SETUP.tmpMode });
  const ports = portBlock();
  writeFileSync(path.join(dir, "run.sh"), script(job, dir, ports));
  writeFileSync(path.join(dir, "launch.sh"), SETUP.launcher);
  supervise(dir);
  writeFileSync(path.join(dir, "log"), "");
  const leased = job.devices
    .map((device) => phones[device])
    .filter((phone) => phone != null)
    .map(({ platform, id }) => `${platform} ${id}\n`);
  if (leased.length > 0)
    writeFileSync(path.join(dir, "devices"), leased.join(""));
  if (
    job.checkout != null &&
    !existsSync(path.join(values.checkouts, job.checkout))
  )
    saveUsage(job.checkout, { size: 0, end: Date.now(), commit: job.commit });
  const unit = `nativium-job-${key}-${randomBytes(4).toString("hex")}`;
  const budget = isPlanted("granted-cap")
    ? job.memory
    : Math.max(job.memory, job.declared);
  const services = serviceIds();
  const local: Local = {
    id: job.id,
    attempt: job.attempt,
    dir,
    pid: launch(dir, unit, budget, tierOf(job).weight),
    leader: null,
    unit,
    offset: 0,
    isStopping: false,
    isFenced: false,
    isTimedOut: false,
    isCleaned: false,
    exit: null,
    started: Date.now(),
    ...limitFor(job, dir),
    label: job.class,
    peak: 0,
    devices: job.devices,
    checkout: job.checkout,
    memory: budget,
    overSince: null,
    capped: false,
    warned: false,
    killed: false,
    cpu: 0,
    load: null,
    ports,
    recovered: 0,
    commit: job.commit,
    services,
    regrant: isRegranted(job) ? "pending" : null,
  };
  if (isPlanted("die-unrecorded") || isPlanted("never-record"))
    logLine(`worker: launched ${key} unrecorded (${local.pid}, ${unit})`);
  if (isPlanted("die-unrecorded")) process.kill(process.pid, "SIGKILL");
  if (isPlanted("never-record")) return;
  if (!isSystemd)
    local.leader = leaderStart(local.pid) ?? leaderStart(local.pid) ?? null;
  record(local);
  if (isPlanted("late-services")) local.services = servicesAtExit(dir);
  if (isPlanted("die-recorded")) process.kill(process.pid, "SIGKILL");
  locals.set(key, local);
}

const SERVICES: Record<string, { platform: string; pattern: Array<string> }> = {
  adb: { platform: "android", pattern: ["-f", "fork-server server"] },
  coresimulator: {
    platform: "ios",
    pattern: ["-x", "com.apple.CoreSimulator.CoreSimulatorService"],
  },
};

const heldUntil = new Map<string, number>();

function unknown(): string | null {
  return isPlanted("probe-as-stopped") ? "" : null;
}

function servicesAtExit(dir: string): Record<string, string | null> {
  const deadline = Date.now() + 5000;
  while (!existsSync(path.join(dir, "exit")) && Date.now() < deadline)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  return serviceIds();
}

function serviceIds(): Record<string, string | null> {
  const fake = process.env.NATIVIUM_SCHEDULER_TEST_SERVICES;
  const isFake =
    fake != null && process.env.NATIVIUM_SCHEDULER_TEST_RUN != null;
  const ids: Record<string, string | null> = {};
  for (const [service, { pattern }] of Object.entries(SERVICES)) {
    const file = path.join(fake ?? "", service);
    if (isFake) {
      const found = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
      ids[service] = found === "error" ? unknown() : found;
      continue;
    }
    try {
      ids[service] = execFileSync(
        "pgrep",
        ["-u", os.userInfo().username, ...pattern],
        { encoding: "utf8", timeout: 5000 },
      )
        .trim()
        .split("\n")
        .toSorted((a, b) => a.localeCompare(b))
        .join(",");
    } catch (error) {
      ids[service] =
        (error as { status?: number }).status === 1 ? "" : unknown();
    }
  }
  return ids;
}

function isHeldDuring(service: string, local: Local): boolean {
  if (local.devices.includes(service)) return true;
  for (const other of locals.values())
    if (other.devices.includes(service) && !other.isCleaned) return true;
  return (heldUntil.get(service) ?? 0) >= local.started;
}

function doesUsePlatform(local: Local, platform: string): boolean {
  return (
    isPlanted("every-job") ||
    local.devices.some((device) => offers[device]?.platform === platform)
  );
}

function restartedServices(local: Local): Array<string> {
  if (local.services == null || isPlanted("unheld-restart")) return [];
  const now = serviceIds();
  return Object.entries(local.services)
    .filter(
      ([service, before]) =>
        doesUsePlatform(local, SERVICES[service]?.platform ?? "") &&
        before != null &&
        before !== "" &&
        now[service] != null &&
        now[service] !== before &&
        !isHeldDuring(service, local),
    )
    .map(([service]) => service);
}

function didSignal(pid: number, signal: NodeJS.Signals | 0): boolean {
  if (pid === 0) return false;
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

function bounded(ms: number): {
  timeout: IoTimeout;
  killSignal: NodeJS.Signals;
} {
  return {
    timeout: ioTimeout(isPlanted("unbounded-ps") ? 0 : ms),
    killSignal: "SIGKILL",
  };
}

function isReaped(state: string): boolean {
  return state.startsWith("Z") && !isPlanted("zombie-as-alive");
}

function listingEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C" };
  if (!isPlanted("host-zone")) environment.TZ = "UTC";
  return environment;
}

const inUtc = (start: string): string => `${start} UTC`;

function savedStart(start: string | null | undefined): string | null {
  if (start == null) return null;
  return start.endsWith(" UTC") || isPlanted("old-record-as-utc")
    ? start
    : null;
}

function leaderStart(pid: number): string | null | undefined {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const args = ["-o", "lstart=", "-o", "stat=", "-p", String(pid)];
  const listed = spawnSync("ps", args, {
    ...bounded(2000),
    encoding: "utf8",
    env: listingEnvironment(),
  });
  const isWhole = listed.error == null || isPlanted("late-check-as-gone");
  const isAnswered =
    isWhole &&
    (listed.status === 0 ||
      (listed.status === 1 &&
        (listed.stderr.trim() === "" || isPlanted("ps-error-as-gone"))));
  if (!isAnswered) return isPlanted("failed-ps-as-gone") ? null : undefined;
  const text = listed.stdout.trim();
  if (text === "") return null;
  const [, start, state = ""] = /^(.*\d{4})\s+(\S+)$/.exec(text) ?? [];
  if (start == null) return undefined;
  return isReaped(state) ? null : inUtc(start);
}

const LEGACY_LEADER = seconds(15);

function isLaunchedAt(start: string, started: number): boolean {
  const at = Date.parse(start);
  return at >= started - LEGACY_LEADER && at <= started + seconds(2);
}

function isOwnGroup(
  pid: number,
  leader: string | null | undefined,
  started: number,
): boolean | undefined {
  if (isPlanted("unverified-kill")) return true;
  const start = leaderStart(pid);
  if (start === undefined) return undefined;
  if (start == null) return false;
  if (leader != null) return start === leader;
  return isLaunchedAt(start, started);
}

const verified = new WeakMap<Launched, number>();

const unlisted = new WeakMap<Launched, number>();

function noteAnswer(local: Launched, isAnswered: boolean): void {
  if (isAnswered) unlisted.delete(local);
  else if (!unlisted.has(local)) unlisted.set(local, performance.now());
}

function isVerified(local: Launched, signal: NodeJS.Signals | 0): boolean {
  const at = verified.get(local);
  if (signal === 0 && at != null && performance.now() - at < seconds(5))
    return true;
  const isOwn = isOwnGroup(local.pid, local.leader, local.started);
  noteAnswer(local, isOwn !== undefined);
  if (isOwn === undefined) return signal === 0;
  if (!isOwn) return false;
  verified.set(local, performance.now());
  return true;
}

function didSignalTree(local: Launched, signal: NodeJS.Signals | 0): boolean {
  if (!isVerified(local, signal)) return false;
  return didSignal(isPlanted("process-tree") ? local.pid : -local.pid, signal);
}

function isUnitActive(unit: string): boolean | undefined {
  try {
    const state = execFileSync(
      "systemctl",
      ["--user", "show", "--property=ActiveState", "--value", unit],
      {
        ...bounded(5000),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    if (["active", "activating", "deactivating", "reloading"].includes(state))
      return true;
    const isDown =
      ["inactive", "failed"].includes(state) ||
      isPlanted("unlisted-state-as-gone");
    return isDown ? false : undefined;
  } catch {
    return isPlanted("failed-systemctl-as-gone") ? false : undefined;
  }
}

type Listed = {
  pid: number;
  parent: number;
  group: number;
  rss: number;
  cpu: number;
  state: string;
  start: string;
  command: string;
  id?: string;
  origin?: string;
};

function cpuSeconds(time: string): number {
  const [days = "0", clock = ""] = time.includes("-")
    ? time.split("-")
    : ["0", time];
  const fields = clock.split(":");
  let total = 0;
  for (const field of fields) total = total * 60 + Number(field);
  return Number(days) * 86_400 + total;
}

async function listProcesses(): Promise<Array<Listed>> {
  try {
    const { stdout } = await run(
      "ps",
      ["-A", "-o", "pid=,ppid=,pgid=,rss=,time=,stat=,lstart=,command="],
      {
        ...bounded(5000),
        env: listingEnvironment(),
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    const processes: Array<Listed> = [];
    for (const line of stdout.split("\n")) {
      const match =
        /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(\S+)\s+(\S+ +\S+ +\d+ +[\d:]+ +\d{4})\s(.*)$/.exec(
          line,
        );
      if (match != null)
        processes.push({
          pid: Number(match[1]),
          parent: Number(match[2]),
          group: Number(match[3]),
          rss: Number(match[4]) / 1024,
          cpu: cpuSeconds(match[5] ?? "0"),
          state: match[6] ?? "",
          start: inUtc(match[7] ?? ""),
          command: (match[8] ?? "").trimStart(),
        });
    }
    return processes;
  } catch {
    return [];
  }
}

const FOOTPRINT_SOURCE = `import Darwin
while let line = readLine() {
  guard let pid = Int32(line) else { continue }
  var info = rusage_info_v4()
  let result = withUnsafeMutablePointer(to: &info) {
    $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
      proc_pid_rusage(pid, RUSAGE_INFO_V4, $0)
    }
  }
  var ids = [UInt64](repeating: 0, count: 7)
  let size = proc_pidinfo(pid, 17, 0, &ids, 56)
  if result == 0 {
    print(
      pid, info.ri_phys_footprint, size == 56 ? ids[2] : 0, size == 56 ? ids[3] : 0)
  }
}
`;

function footprintPath(): string | null {
  if (isSystemd || process.platform !== "darwin") return null;
  const digest = createHash("sha256")
    .update(FOOTPRINT_SOURCE)
    .digest("hex")
    .slice(0, 16);
  return path.join(
    os.tmpdir(),
    "nativium-footprint",
    digest,
    "nativium-footprint",
  );
}

async function buildFootprints(tool: string): Promise<void> {
  if (existsSync(tool)) return;
  const folder = path.dirname(tool);
  const building = `${folder}-${process.pid}`;
  const source = path.join(building, "footprint.swift");
  const built = path.join(building, "nativium-footprint");
  try {
    mkdirSync(building, { recursive: true });
    writeFileSync(source, FOOTPRINT_SOURCE);
    await execute("xcrun", ["swiftc", "-O", source, "-o", built], {
      timeout: 120_000,
      killSignal: "SIGKILL",
    });
    mkdirSync(folder, { recursive: true });
    renameSync(built, tool);
  } finally {
    rmSync(building, { recursive: true, force: true });
  }
}

const footprints: {
  tool: string | null;
  isBuilding: boolean;
  isFailing: boolean;
  unbuilt?: string;
} = { tool: footprintPath(), isBuilding: false, isFailing: false };

if (footprints.tool != null)
  try {
    await buildFootprints(footprints.tool);
  } catch (error) {
    logLine(
      `worker: can't build the footprint tool, so Mac jobs count resident memory: ${String(error)}`,
    );
    footprints.tool = null;
  }

async function rebuildFootprints(): Promise<void> {
  const { tool, isBuilding } = footprints;
  if (tool == null || isBuilding || isPlanted("no-tool-rebuild")) return;
  footprints.isBuilding = true;
  try {
    await buildFootprints(tool);
    delete footprints.unbuilt;
    logLine("worker: built the footprint tool again");
  } catch (error) {
    const [why = ""] = String(error).split("\n", 1);
    footprints.unbuilt = ` (it's gone and can't be built again: ${why})`;
    logLine(`worker: the footprint tool failed${footprints.unbuilt}`);
  } finally {
    footprints.isBuilding = false;
  }
}

async function physical(
  processes: Array<Listed>,
): Promise<Array<Listed> | null> {
  const { tool } = footprints;
  if (tool == null || isPlanted("rss-peak")) return processes;
  const values = new Map<number, Pick<Listed, "rss" | "id" | "origin">>();
  try {
    const { stdout } = await run(tool, [], {
      ...bounded(5000),
      maxBuffer: 16 * 1024 * 1024,
      input: processes.map(({ pid }) => pid).join("\n"),
    });
    for (const line of stdout.split("\n")) {
      const [pid, bytes, id = "0", origin = "0"] = line.split(" ", 4);
      if (bytes != null)
        values.set(Number(pid), {
          rss: Number(bytes) / 1_048_576,
          ...(id !== "0" && { id, origin }),
        });
    }
  } catch {
    footprints.isFailing = true;
    if (footprints.unbuilt == null && !existsSync(tool))
      void rebuildFootprints();
    return isPlanted("unmeasured-as-whole") ? processes : null;
  }
  footprints.isFailing = false;
  return processes.map((listed) => ({
    ...listed,
    rss: 0,
    ...values.get(listed.pid),
  }));
}

function groupMemory(processes: Array<Listed>): Map<number, number> {
  const groups = new Map<number, number>();
  for (const { group, rss } of processes)
    groups.set(group, (groups.get(group) ?? 0) + rss);
  return groups;
}

function deviceGroups(
  local: Launched,
  processes: Array<Listed>,
  tree: Array<Listed>,
): Set<number> {
  const owned = new Set<number>();
  const counted = new Set(tree.map(({ group }) => group));
  const file = path.join(local.dir, "devices");
  if (!existsSync(file)) return owned;
  const markers = lines(file)
    .map((line) => deviceMarker(line))
    .filter((marker) => marker != null);
  for (const { group, command } of processes)
    if (
      !counted.has(group) &&
      group !== local.pid &&
      markers.some((marker) => command.includes(marker))
    )
      owned.add(group);
  return owned;
}

function deviceMemory(owned: Set<number>, groups: Map<number, number>): number {
  if (isPlanted("device-memory")) return 0;
  let total = 0;
  for (const group of owned) total += groups.get(group) ?? 0;
  return total;
}

type CpuSeen = Map<number, { first: number; last: number }>;

const deviceCpu = new WeakMap<Launched, CpuSeen>();

const treeCpu = new WeakMap<Launched, CpuSeen>();

function trackCpu(
  usage: WeakMap<Launched, CpuSeen>,
  local: Launched,
  processes: Array<Listed>,
  isOwnedFromStart: boolean,
): void {
  const seen =
    usage.get(local) ?? new Map<number, { first: number; last: number }>();
  usage.set(local, seen);
  for (const { pid, cpu } of processes) {
    const known = seen.get(pid);
    if (known == null)
      seen.set(pid, { first: isOwnedFromStart ? 0 : cpu, last: cpu });
    else known.last = Math.max(known.last, cpu);
  }
}

function usedCpu(seen: CpuSeen | undefined): number {
  const entries = [...(seen?.values() ?? [])];
  let total = 0;
  for (const { first, last } of entries) total += last - first;
  return total;
}

const cgroups = new Map<string, string>();

function unitMemory(unit: string): number | null {
  try {
    if (isPlanted("cache-peak")) {
      const bytes = execFileSync(
        "systemctl",
        ["--user", "show", "--property=MemoryCurrent", "--value", unit],
        { ...bounded(5000), encoding: "utf8" },
      ).trim();
      return /^\d+$/.test(bytes) ? Number(bytes) / 1024 / 1024 : 0;
    }
    const group =
      cgroups.get(unit) ??
      execFileSync(
        "systemctl",
        ["--user", "show", "--property=ControlGroup", "--value", unit],
        { ...bounded(5000), encoding: "utf8" },
      ).trim();
    if (group !== "") cgroups.set(unit, group);
    return cgroupMemory(group);
  } catch {
    return isPlanted("unanswered-as-empty") ? 0 : null;
  }
}

const SHARED_DAEMONS = [
  /^(?:\S*\/)?adb .*\bfork-server server\b/,
  /^\S*java .*\borg\.jetbrains\.kotlin\.daemon\.KotlinCompileDaemon\b/,
  /^\/System\/Library\/PrivateFrameworks\/DiskImages\.framework\/Resources\/diskimages-helper /,
];

function treeFrom(
  roots: Array<Listed>,
  processes: Array<Listed>,
  areGroupsJoined: boolean,
): Array<Listed> {
  const children = Map.groupBy(processes, ({ parent }) => parent);
  const groups = Map.groupBy(processes, ({ group }) => group);
  const counted = new Map<number, Listed>();
  const pending = [...roots];
  for (let next = pending.pop(); next != null; next = pending.pop()) {
    if (counted.has(next.pid)) continue;
    counted.set(next.pid, next);
    pending.push(...(children.get(next.pid) ?? []));
    if (areGroupsJoined) pending.push(...(groups.get(next.group) ?? []));
  }
  return [...counted.values()];
}

type Family = { members: Array<Member>; ids: Set<string>; named: Set<number> };

const families = new Map<string, Family>();

function membersIn(file: string): Array<Member> {
  try {
    const members = JSON.parse(readFileSync(file, "utf8")) as Array<{
      pid?: unknown;
      start?: unknown;
    }>;
    return members.map(({ pid, start }) => {
      if (
        typeof start !== "string" ||
        savedStart(start) == null ||
        !Number.isSafeInteger(pid)
      )
        throw new Error(`${file} isn't whole`);
      return { pid: pid as number, start };
    });
  } catch {
    return [];
  }
}

function familyOf(job: Launched): Family {
  const known = families.get(job.dir);
  if (known != null) return known;
  const saved = membersIn(path.join(job.dir, "family"));
  const launched =
    job.leader == null ? [] : [{ pid: job.pid, start: job.leader }];
  const family: Family = {
    members: saved.length > 0 ? saved : launched,
    ids: new Set(),
    named: new Set(),
  };
  families.set(job.dir, family);
  return family;
}

function isUnsavedLauncher(
  job: Launched,
  { pid, group, start }: Listed,
): boolean {
  return (
    job.leader == null &&
    pid === job.pid &&
    group === pid &&
    (isLaunchedAt(start, job.started) || isPlanted("launcher-by-pid")) &&
    !isPlanted("unsaved-as-unknown")
  );
}

function track(
  job: Launched,
  processes: Array<Listed>,
  marked = new Map<number, string>(),
): { tree: Array<Listed>; own: Array<Listed> } {
  if (processes.length === 0) return { tree: [], own: [] };
  const family = familyOf(job);
  const starts = new Map(family.members.map(({ pid, start }) => [pid, start]));
  const tree = treeFrom(
    processes.filter((listed) => {
      const { pid, start, id, origin } = listed;
      return (
        marked.get(pid) === start ||
        starts.get(pid) === start ||
        (id != null && family.ids.has(id)) ||
        (origin != null &&
          family.ids.has(origin) &&
          !isPlanted("origin-blind")) ||
        isUnsavedLauncher(job, listed) ||
        (starts.has(pid) && isPlanted("reused-pid"))
      );
    }),
    processes,
    true,
  );
  const daemons = processes.filter(({ command }) =>
    SHARED_DAEMONS.some((pattern) => pattern.test(command)),
  );
  const shared = new Set(
    treeFrom(isPlanted("reap-shared") ? [] : daemons, processes, false).map(
      ({ pid }) => pid,
    ),
  );
  const own = tree.filter(
    ({ pid, state }) => !shared.has(pid) && !isReaped(state),
  );
  for (const { id } of own) if (id != null) family.ids.add(id);
  const members = own.map(({ pid, start }) => ({ pid, start }));
  const isChanged = JSON.stringify(members) !== JSON.stringify(family.members);
  family.members = members;
  if (isChanged)
    writeWhole(path.join(job.dir, "family"), JSON.stringify(members));
  return { tree, own: isPlanted("own-group") ? [] : own };
}

async function markedPids(job: Launched): Promise<Map<number, string> | null> {
  const found = new Map<number, string>();
  if (process.platform !== "darwin" || isPlanted("unmarked")) return found;
  const marker = ` NATIVIUM_JOB_REPORT=${path.join(job.dir, "report")} `;
  try {
    const { stdout } = await run(
      "ps",
      ["-A", "-wwE", "-o", "pid=,lstart=,command="],
      {
        ...bounded(5000),
        env: listingEnvironment(),
        maxBuffer: 256 * 1024 * 1024,
      },
    );
    for (const line of stdout.split("\n")) {
      if (!`${line} `.includes(marker)) continue;
      const match = /^\s*(\d+)\s+(\S+ +\S+ +\d+ +[\d:]+ +\d{4})\s/.exec(line);
      if (match?.[2] != null) found.set(Number(match[1]), inUtc(match[2]));
    }
    return found;
  } catch {
    return null;
  }
}

const groupsAsked = new WeakSet<Launched>();

const REAP_BOUND = seconds(30);

const unseen = new WeakMap<Launched, number>();

function shouldWaitForListing(job: Launched, isListed: boolean): boolean {
  if (isListed || isPlanted("unseen-kill")) {
    unseen.delete(job);
    return false;
  }
  if (!isVerified(job, "SIGKILL")) return true;
  const since = unseen.get(job) ?? performance.now();
  unseen.set(job, since);
  return (
    performance.now() - since < REAP_BOUND || isPlanted("unbounded-unseen")
  );
}

function signalEscaped(
  job: Launched,
  { pid, group, command }: Listed,
  signal: NodeJS.Signals,
): void {
  const { named } = familyOf(job);
  if (!didSignal(pid, signal) || group === job.pid || named.has(pid)) return;
  named.add(pid);
  if (!isPlanted("unnamed-escape"))
    logLine(
      `worker: sent ${signal} to ${pid} (${command.split(" ", 1)[0]}), which job ${path.basename(job.dir)} started outside its process group`,
    );
}

async function reap(
  job: Launched,
  signal: NodeJS.Signals | 0,
): Promise<Array<Listed> | null> {
  const [marked, plain] = await Promise.all([markedPids(job), listProcesses()]);
  const measured = await physical(plain);
  if (!existsSync(job.dir)) return [];
  const processes = measured ?? plain;
  const { own } = isPlanted("stop-unsampled")
    ? track(job, processes, marked ?? undefined)
    : trackUse(job, processes, marked ?? undefined);
  const hasFailed =
    processes.length === 0 || marked == null || measured == null;
  const listed = hasFailed && !isPlanted("empty-listing-as-gone") ? null : own;
  if (signal === 0 || (signal === "SIGKILL" && isPlanted("immune")))
    return listed;
  if (shouldWaitForListing(job, plain.length > 0)) return listed;
  const isGroupSignaled =
    (signal === "SIGTERM" && groupsAsked.has(job)) ||
    didSignalTree(job, signal);
  if (isGroupSignaled && signal === "SIGTERM") groupsAsked.add(job);
  for (const each of own)
    if (!(isGroupSignaled && each.group === job.pid))
      signalEscaped(job, each, signal);
  return listed;
}

function treeMemory(
  tree: Array<Listed>,
  root: number,
  processes: Array<Listed>,
): number {
  if (isPlanted("group-peak")) return groupMemory(processes).get(root) ?? 0;
  let total = 0;
  for (const { rss } of tree) total += rss;
  return total;
}

const OVER_CAP = 5;

const deviceUse = new Map<Local, number>();

const sampling = { isRunning: false };

async function sample(): Promise<void> {
  if (sampling.isRunning) return;
  sampling.isRunning = true;
  try {
    await sampleJobs();
  } finally {
    sampling.isRunning = false;
  }
}

function trackUse(
  local: Launched,
  processes: Array<Listed>,
  marked?: Map<number, string>,
): { tree: Array<Listed>; own: Array<Listed>; owned: Set<number> } {
  const { tree, own } = isSystemd
    ? { tree: [], own: [] }
    : track(local, processes, marked);
  if (!isPlanted("no-tree-cpu")) trackCpu(treeCpu, local, tree, true);
  const owned = deviceGroups(local, processes, tree);
  if (!isPlanted("device-cpu"))
    trackCpu(
      deviceCpu,
      local,
      processes.filter(({ group }) => owned.has(group)),
      false,
    );
  return { tree, own, owned };
}

async function sampleJobs(): Promise<void> {
  const running: Array<Local> = [];
  for (const local of locals.values())
    if (local.exit == null) running.push(local);
  if (running.length === 0) return;
  const plain = await listProcesses();
  const processes = (await physical(plain)) ?? plain;
  const groups = groupMemory(processes);
  for (const local of running) {
    if (local.exit != null || !existsSync(local.dir)) continue;
    const { tree, owned } = trackUse(local, processes);
    const own = isSystemd
      ? unitMemory(local.unit)
      : treeMemory(tree, local.pid, processes);
    if (own == null) continue;
    const device = deviceMemory(owned, groups);
    deviceUse.set(local, device);
    local.live = Math.round(own + device);
    local.peak = Math.max(local.peak, local.live);
    if (!isSystemd) enforceCap(local, own + device);
  }
}

function enforceCap(local: Local, used: number): void {
  if (local.memory <= 0 || isPlanted("no-memory-cap")) return;
  if (used <= capOf(local.memory)) {
    local.overSince = null;
    return;
  }
  const now = performance.now();
  local.overSince ??= now;
  if (local.capped || now - local.overSince < seconds(OVER_CAP)) return;
  local.capped = true;
  stop(local);
}

function warnCap(local: Local, used: number): void {
  if (
    jobsSlice === "" ||
    local.warned ||
    local.memory <= 0 ||
    used <= capOf(local.memory)
  )
    return;
  local.warned = true;
  append(
    local,
    capWarning(local.id, Math.round(used), local.memory, jobsSlice),
  );
}

const unitCpu = new Map<Local, number>();

function sampleUnit(local: Local): void {
  const group = cgroups.get(local.unit);
  if (group == null || local.exit != null) return;
  const own = unitMemory(local.unit);
  if (own == null) return;
  const used = own + (deviceUse.get(local) ?? 0);
  local.live = Math.round(used);
  local.peak = Math.max(local.peak, local.live);
  warnCap(local, used);
  try {
    const usage = /^usage_usec (\d+)$/m.exec(
      readFileSync(path.join("/sys/fs/cgroup", group, "cpu.stat"), "utf8"),
    )?.[1];
    if (usage != null)
      unitCpu.set(
        local,
        Math.max(unitCpu.get(local) ?? 0, Number(usage) / 1e6),
      );
  } catch {}
}

function sampleUnits(): void {
  for (const local of locals.values()) sampleUnit(local);
}

const isSampled = !isPlanted("no-periodic-sample");
if (isSystemd && isSampled && !isPlanted("slow-peak"))
  setInterval(sampleUnits, 50).unref();
if (isSampled && !isPlanted("poll-sample"))
  setInterval(() => void sample(), Math.max(200, seconds(1))).unref();

function isTreeAlive(local: Local): boolean {
  if (!isSystemd) return didSignalTree(local, 0);
  const isActive = isUnitActive(local.unit);
  noteAnswer(local, isActive !== undefined);
  return isActive !== false;
}

const LISTING_BOUND = seconds(120);

function isUnlistable(local: Local): boolean {
  const since = unlisted.get(local);
  return (
    since != null &&
    performance.now() - since > LISTING_BOUND &&
    !isPlanted("unbounded-listing")
  );
}

const LISTER = isSystemd ? "systemctl" : "ps";

function hold(local: Local, alive: Array<Listed> | null): void {
  const { id, memory, checkout, devices } = local;
  const lister = footprints.isFailing ? "the footprint tool" : LISTER;
  const unbuilt = footprints.isFailing ? (footprints.unbuilt ?? "") : "";
  const bound = `${Math.round(REAP_BOUND / 1000 / scale)} s`;
  const left =
    isSystemd && !unlisted.has(local)
      ? `job ${id} left its unit ${local.unit} running on ${host}, still there ${bound} after SIGKILL`
      : alive == null || unlisted.has(local)
        ? `job ${id} is over on ${host}, but ${lister} failed for ${bound}${unbuilt}, so nothing shows its processes are gone (${isSystemd ? local.unit : `group ${local.pid}`})`
        : `job ${id} left ${alive.map(({ pid, command }) => `${pid} (${command.slice(0, 100)})`).join(", ")} on ${host}, still there ${bound} after SIGKILL`;
  const kept = new Intl.ListFormat("en-US").format([
    "its slot",
    memory > 0 ? `its ${memory} MB` : "its memory",
    ...(checkout == null ? [] : [`its checkout ${checkout}`]),
    ...devices,
  ]);
  local.held = `${left}; ${kept} stay held until ${lister} shows they are gone`;
  local.heldAt = Date.now();
  save(local);
  logLine(`worker: ${local.held}`);
  append(local, `scheduler: infrastructure failure: ${local.held}\n`);
}

function keep(local: Local): void {
  local.isFenced = true;
  local.exit = null;
  save(local);
}

function save(local: Local): void {
  writeWhole(path.join(local.dir, "local.json"), JSON.stringify(local));
}

function isInGrace(local: Local): boolean {
  return (
    local.held == null &&
    local.stopped != null &&
    !isPlanted("no-stop-grace") &&
    (Date.now() - local.stopped < STOP_GRACE || isPlanted("no-hard-stop"))
  );
}

function isStillRunning(local: Local): boolean {
  const isWanted =
    local.held == null &&
    (local.stopped == null || isInGrace(local) || isPlanted("unbounded-stop"));
  if (
    !isWanted ||
    existsSync(path.join(local.dir, "exit")) ||
    !isTreeAlive(local)
  )
    return false;
  if (!isUnlistable(local)) {
    local.reaped = null;
    return true;
  }
  if (local.reaped == null)
    append(
      local,
      `scheduler: infrastructure failure: ${LISTER} on ${host} couldn't list job ${local.id}'s launcher for ${Math.round(LISTING_BOUND / 1000 / scale)} s, so the worker is ending the job\n`,
    );
  return false;
}

function killUnit(local: Local): null {
  spawn("systemctl", ["--user", "kill", "--signal=SIGKILL", local.unit], {
    ...bounded(5000),
    stdio: "ignore",
  }).on("error", () => {});
  return null;
}

const asked = new WeakSet<Local>();

async function ask(local: Local): Promise<void> {
  if (asked.has(local)) return;
  asked.add(local);
  if (isSystemd) {
    const again = (code: number | null): void => {
      if (code !== 0 && !isPlanted("one-sigterm")) asked.delete(local);
    };
    spawn("systemctl", ["--user", "stop", local.unit], { stdio: "ignore" })
      .on("error", () => {
        again(null);
      })
      .on("exit", again);
    return;
  }
  const listed = await reap(local, "SIGTERM");
  if ((listed == null || unlisted.has(local)) && !isPlanted("one-sigterm"))
    asked.delete(local);
}

const STOP_MARGIN = seconds(5);

function isUnitOverdue(local: Local): boolean {
  if (local.stopped == null || isInGrace(local)) return false;
  const isLate = Date.now() - local.stopped > STOP_GRACE + STOP_MARGIN;
  return !asked.has(local) || (isLate && !isPlanted("trusted-stop"));
}

function holdOverdue(local: Local, alive: Array<Listed> | null): void {
  if (local.held != null) return;
  local.reaped ??= Date.now();
  if (Date.now() - local.reaped > REAP_BOUND) hold(local, alive);
}

async function isGone(local: Local): Promise<boolean> {
  if (isSystemd && !isTreeAlive(local)) return true;
  const isGraceful = isInGrace(local);
  if (isGraceful) await ask(local);
  const isAnswered = isSystemd && local.held == null && !unlisted.has(local);
  if (isAnswered && !isUnitOverdue(local)) {
    local.reaped = null;
    return false;
  }
  if (isStillRunning(local) || (isSystemd && isGraceful)) return false;
  const alive = isSystemd
    ? killUnit(local)
    : await reap(local, isGraceful ? 0 : "SIGKILL");
  if (alive?.length === 0 && !isTreeAlive(local)) return true;
  if (!isGraceful) holdOverdue(local, alive);
  return false;
}

function stop(local: Local): void {
  if (local.isStopping) return;
  local.isStopping = true;
  local.stopped = Date.now();
  if (isSystemd && !isPlanted("stop-unsampled")) sampleUnit(local);
  void ask(local);
  if (isSystemd || isPlanted("no-hard-stop")) return;
  setTimeout(() => {
    if (local.exit == null) void reap(local, "SIGKILL");
  }, STOP_GRACE).unref();
}

const COLD_LIMIT = 1800;

function warmStamp(checkout: string): string {
  return path.join(values.checkouts, ".warm", checkout);
}

function limitFor(job: Job, dir: string): { limit: number; limitWhy?: string } {
  if (
    job.checkout == null ||
    existsSync(warmStamp(job.checkout)) ||
    isPlanted("no-cold-limit")
  )
    return { limit: job.limit };
  const limit = Math.max(2 * job.limit, COLD_LIMIT);
  writeFileSync(
    path.join(dir, "log"),
    `scheduler: checkout ${job.checkout} on ${host} has no build stamp yet, so this cold run gets a limit of ${limit} s instead of ${job.limit} s\n`,
    { flag: "a" },
  );
  return {
    limit,
    limitWhy: "its cold-run limit, since its checkout had no build stamp",
  };
}

function markWarm(local: Local): void {
  if (local.exit !== 0 || local.checkout == null) return;
  mkdirSync(path.dirname(warmStamp(local.checkout)), { recursive: true });
  writeFileSync(warmStamp(local.checkout), "");
}

function hasReported(
  local: Local,
  hasGone: boolean,
  exitFile: string,
): boolean {
  if (!hasGone && local.isFenced) return false;
  local.exit =
    existsSync(exitFile) && isPlanted("held-pass")
      ? Number(readFileSync(exitFile, "utf8").trim())
      : INFRASTRUCTURE;
  if (!hasGone) return true;
  local.held = null;
  logLine(
    `worker: ${LISTER} on ${host} shows job ${local.id}'s processes are gone, so all it held is free`,
  );
  return true;
}

async function hasEnded(local: Local): Promise<boolean> {
  if (local.exit != null && local.held == null) return true;
  const exitFile = path.join(local.dir, "exit");
  const hasGone = await isGone(local);
  if (local.held != null) return hasReported(local, hasGone, exitFile);
  if (!hasGone) return false;
  local.cpu = ownCpu(local) + usedCpu(deviceCpu.get(local));
  local.load = isPlanted("no-end-load") ? null : (os.loadavg()[0] ?? null);
  if (local.isTimedOut) {
    local.exit = isPlanted("limit-exit") ? 124 : INFRASTRUCTURE;
    return true;
  }
  if (existsSync(exitFile) && !local.capped) {
    local.exit = Number(readFileSync(exitFile, "utf8").trim());
    markWarm(local);
    return true;
  }
  const killed = killOf(local);
  if (killed != null) {
    local.exit = killed.exit;
    local.killed = killed.isOver;
    append(local, killed.report);
    return true;
  }
  local.exit = local.isStopping ? 143 : 75;
  if (!local.isStopping)
    append(
      local,
      `\ninfrastructure failure: job ${local.id}'s processes on ${host} ended without an exit code: its worker stopped or restarted, or something outside the scheduler stopped them\n`,
    );
  return true;
}

function ownCpu(local: Local): number {
  if (isPlanted("no-job-cpu")) return 0;
  if (isSystemd) return unitCpu.get(local) ?? 0;
  const file = path.join(local.dir, "times");
  const children = existsSync(file)
    ? (readFileSync(file, "utf8").trim().split("\n", 2)[1] ?? "")
    : "";
  let waited = 0;
  for (const [, minutes, rest] of children.matchAll(/(\d+)m([\d.]+)s/g))
    waited += Number(minutes) * 60 + Number(rest);
  return Math.max(waited, usedCpu(treeCpu.get(local)));
}

function killOf(local: Local): Kill | null {
  if (local.capped)
    return cappedKill(
      local.id,
      local.peak,
      local.memory,
      `the worker after it stayed above its cap for ${OVER_CAP} s`,
    );
  return isSystemd && !local.isStopping ? oomKill(local) : null;
}

function oomKill(local: Local): Kill | null {
  try {
    const shown = execFileSync(
      "systemctl",
      ["--user", "show", "--property=Result,MemoryPeak", local.unit],
      { ...bounded(5000), encoding: "utf8" },
    );
    const journal = execFileSync(
      "journalctl",
      ["--user", "--unit", local.unit, "--lines=50", "--no-pager", "--quiet"],
      { ...bounded(5000), encoding: "utf8" },
    );
    return classifyKill({
      id: local.id,
      host,
      shown,
      journal,
      peak: local.peak,
      memory: local.memory,
      slice: jobsSlice,
    });
  } catch {
    return null;
  }
}

function forget(local: Local): void {
  if (isSystemd)
    spawn("systemctl", ["--user", "reset-failed", local.unit], {
      stdio: "ignore",
    }).on("error", () => {});
  locals.delete(`${local.id}-${local.attempt}`);
  deviceUse.delete(local);
  unitCpu.delete(local);
  cgroups.delete(local.unit);
  families.delete(local.dir);
  removeTree(local.dir);
  removeTree(tmpOf(`${local.id}-${local.attempt}`));
}

function groupState(local: Local): string {
  if (isTreeAlive(local))
    return unlisted.has(local)
      ? `not known, since ${LISTER} doesn't answer`
      : "still running";
  if (isSystemd || !didSignal(-local.pid, 0)) return "not running";
  return "not running, and its group id now names another process, which it leaves alone";
}

function recordedFields(dir: string): Record<string, unknown> {
  const read = (file: string): string => {
    try {
      return readFileSync(path.join(dir, file), "utf8");
    } catch {
      return "";
    }
  };
  const partial = read("local.json");
  if (isPlanted("prefix-pid"))
    return {
      pid: Number(
        /"pid":(\d+)/.exec(partial)?.[1] ?? read("launch.pid").trim(),
      ),
      unit: /"unit":"([^"]+)"/.exec(partial)?.[1],
      leader: /"leader":"([^"]+)"/.exec(partial)?.[1],
      started: Number(/"started":(\d+)/.exec(partial)?.[1] ?? 0),
    };
  try {
    return JSON.parse(read("launch.json")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function textOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function countOf(value: unknown): number | null {
  return Number.isSafeInteger(value) ? Number(value) : null;
}

function launchRecord(
  dir: string,
): Pick<
  Local,
  "pid" | "unit" | "started" | "devices" | "memory" | "checkout" | "ports"
> & { leader: string | null } {
  const found = recordedFields(dir);
  const text = (key: string): string | null => textOf(found[key]);
  const count = (key: string): number | null => countOf(found[key]);
  return {
    pid: count("pid") ?? 0,
    unit: text("unit") ?? "",
    leader: savedStart(text("leader")),
    started: count("started") ?? 0,
    devices: Array.isArray(found.devices)
      ? found.devices.filter((device) => typeof device === "string")
      : [],
    memory: count("memory") ?? 0,
    checkout: text("checkout"),
    ports: count("ports"),
  };
}

async function killAbandoned(job: Local): Promise<Array<Listed> | null> {
  const left = isSystemd
    ? isTreeAlive(job)
      ? killUnit(job)
      : []
    : await reap(job, "SIGKILL");
  return unlisted.has(job) ? null : left;
}

async function reapAbandoned(
  job: Local,
  deadline: number,
): Promise<{ hasFound: boolean; left: Array<Listed> | null }> {
  let hasFound = isTreeAlive(job) && !unlisted.has(job);
  for (;;) {
    const left = await killAbandoned(job);
    hasFound ||= left != null && left.length > 0;
    if (left?.length === 0 || Date.now() > deadline) return { hasFound, left };
    if (left == null && isPlanted("one-abandon-listing"))
      return { hasFound, left: [] };
    await delay(100);
  }
}

function abandonedJob(key: string): Local {
  const dir = path.join(jobs, key);
  const [id = 0, attempt = 0] = key.split("-").map(Number);
  return {
    ...launchRecord(dir),
    id,
    attempt,
    dir,
    offset: 0,
    isStopping: true,
    isFenced: true,
    isAdopted: true,
    isTimedOut: false,
    isCleaned: false,
    exit: INFRASTRUCTURE,
    limit: 0,
    label: "background",
    peak: 0,
    overSince: null,
    capped: false,
    warned: false,
    killed: false,
    cpu: 0,
    load: null,
    recovered: 0,
    commit: null,
  };
}

async function abandonFolder(
  key: string,
  why: string,
  deadline: number,
): Promise<void> {
  const job = abandonedJob(key);
  const { dir, pid, unit } = job;
  const isRecorded = isSystemd ? unit !== "" : pid > 0;
  const { hasFound, left } =
    isRecorded && !isPlanted("abandon-without-kill")
      ? await reapAbandoned(job, deadline)
      : { hasFound: false, left: [] };
  const named = isSystemd ? unit : `group ${pid}`;
  const outcome = isRecorded
    ? left == null
      ? `${LISTER} doesn't show whether its processes are gone (${named})`
      : `none of its processes was found running (${named})`
    : "no whole launch record names its processes, so it signaled none and leaves them to their own orphan watch";
  logLine(
    `worker: abandoned ${key}: ${why}; ${hasFound ? `${left?.length === 0 ? "killed" : "sent SIGKILL to"} its processes (${named})` : outcome}, and its job is lost to this worker`,
  );
  if (left?.length !== 0 && !isPlanted("free-held")) {
    hold(job, left);
    locals.set(key, job);
    return;
  }
  families.delete(dir);
  removeTree(dir);
}

async function restore(): Promise<void> {
  mkdirSync(jobs, { recursive: true });
  if (!isPlanted("pid-after-restore"))
    writeFileSync(pidFile, String(process.pid));
  const found = isPlanted("no-adoption") ? [] : readdirSync(jobs);
  const abandoned: Array<Promise<void>> = [];
  const deadline = Date.now() + REAP_BOUND;
  for (const key of found) {
    try {
      if (isPlanted("recorded-as-lost"))
        throw new Error("planted as unreadable");
      const local = JSON.parse(
        readFileSync(path.join(jobs, key, "local.json"), "utf8"),
      ) as Omit<
        Local,
        "devices" | "memory" | "cpu" | "load" | "ports" | "recovered" | "commit"
      > & {
        devices?: Array<string>;
        memory?: number;
        cpu?: number;
        load?: number | null;
        ports?: number | null;
        recovered?: number;
        commit?: string | null;
      };
      const adopted: Local = {
        ...local,
        leader: savedStart(local.leader),
        devices: local.devices ?? [],
        memory: local.memory ?? 0,
        overSince: null,
        capped: false,
        warned: false,
        killed: false,
        cpu: local.cpu ?? 0,
        load: local.load ?? null,
        ports: local.ports ?? null,
        recovered: local.recovered ?? 0,
        commit: local.commit ?? null,
        offset: 0,
        isStopping: local.held != null,
        stopped: null,
        reaped: null,
        isAdopted: true,
      };
      locals.set(key, adopted);
      logLine(
        `worker: adopted job ${local.id} attempt ${local.attempt} (process group ${local.pid}, ${groupState(adopted)}, taken ${Math.round((Date.now() - local.started) / 1000)} s ago)`,
      );
    } catch (error) {
      abandoned.push(
        abandonFolder(
          key,
          `its local.json can't be read (${error instanceof Error ? error.message : String(error)})`,
          deadline,
        ),
      );
    }
  }
  await Promise.all(abandoned);
  if (isPlanted("no-tmp-sweep")) return;
  for (const entry of readdirSync(TMP_ROOT))
    if (
      entry.startsWith(TMP_PREFIX) &&
      !locals.has(entry.slice(TMP_PREFIX.length))
    )
      removeTree(path.join(TMP_ROOT, entry));
}

function query(local: Local, extra = ""): string {
  return `worker=${encodeURIComponent(name)}&attempt=${local.attempt}${extra}`;
}

function chunk(log: string, offset: number, length: number): Uint8Array {
  const buffer = Buffer.alloc(Math.min(length - offset, UPLOAD));
  const fd = openSync(log, "r");
  readSync(fd, buffer, 0, buffer.length, offset);
  closeSync(fd);
  return new Uint8Array(buffer);
}

function append(local: Local, text: string): void {
  writeFileSync(path.join(local.dir, "log"), text, { flag: "a" });
}

const PLANNED_CAP = 1800;

function raiseForPlan(local: Local): void {
  if (
    local.label !== "gate" ||
    local.isPlanned === true ||
    isPlanted("gate-limit-default")
  )
    return;
  const plan = plannedDurations(local);
  if (plan == null) return;
  local.isPlanned = true;
  if (plan.some((ms) => !(typeof ms === "number" && Number.isFinite(ms))))
    return;
  const ran = Math.ceil((Date.now() - local.started) / seconds(1));
  const planned = Math.ceil(makespan(plan, usedWorkers(local) ?? 1) / 1000);
  const limit = Math.max(
    local.limit,
    Math.min(PLANNED_CAP, ran + Math.ceil(1.5 * planned)),
  );
  if (limit > local.limit)
    append(
      local,
      `scheduler: job ${local.id} planned ${planned} s of tests after ${ran} s of steps, so its run limit rises from ${local.limit} s to ${limit} s (1.5 times its plan past its steps, at most ${PLANNED_CAP} s)\n`,
    );
  if (limit > local.limit)
    local.limitWhy = "its run limit raised for its planned tests";
  local.limit = limit;
  save(local);
}

function limitName(local: Local): string {
  const named = `the ${local.label} class's run limit`;
  if (isPlanted("class-limit-name")) return named;
  if (local.limitWhy != null) return local.limitWhy;
  const allowed = RUN_LIMITS[local.label];
  if (local.limit === allowed) return named;
  return `the run limit it asked for (the ${local.label} class's default is ${allowed} s)`;
}

function enforceLimit(local: Local): void {
  raiseForPlan(local);
  if (
    local.isStopping ||
    isPlanted("run-limit") ||
    Date.now() - local.started <= seconds(local.limit)
  )
    return;
  const steps = runningSteps(local);
  append(
    local,
    `\nscheduler: job ${local.id} on ${host} timed out after ${local.limit} s, ${limitName(local)}, ${steps.length > 0 ? `in ${steps.join(", ")}` : "in no step it reported"}; stopping it as an infrastructure failure\n`,
  );
  local.isTimedOut = true;
  stop(local);
}

async function tool(command: Array<string>): Promise<string> {
  const { stdout } = await run(
    "/bin/sh",
    [
      "-c",
      `[ -f ${quote(values.profile)} ] && . ${quote(values.profile)}; exec ${command.map((part) => quote(part)).join(" ")}`,
    ],
    { timeout: ioTimeout(60_000) },
  );
  return stdout;
}

function saveQuarantine(): void {
  writeFileSync(quarantined, JSON.stringify([...quarantine]));
}

function lines(file: string): Array<string> {
  return existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter(Boolean)
    : [];
}

function holdDevice(local: Local, device: string, reason: string): void {
  quarantine.set(device, {
    lines: lines(path.join(local.dir, "devices")),
    reason,
    job: local.id,
  });
  saveQuarantine();
}

async function verifyDevices(local: Local): Promise<void> {
  const registered = lines(path.join(local.dir, "devices"));
  if (registered.length === 0) return;
  const { fixed, failed } = await verify(tool, registered, phoneIds);
  if (!isPlanted("uncounted-recovery")) local.recovered += fixed.length;
  for (const found of fixed)
    append(
      local,
      `scheduler: recovered: on ${host}, ${found}; the job's cleanup missed it, and the worker cleaned it up\n`,
    );
  if (failed.length === 0) return;
  const reason = failed.join("; ");
  for (const device of local.devices) {
    const unreleased = quarantine.get(device);
    quarantine.set(device, { ...unreleased, lines: registered, reason });
  }
  saveQuarantine();
  const held =
    local.devices.length === 0
      ? ""
      : `; ${local.devices.join(", ")} stays held back until it passes`;
  append(
    local,
    `scheduler: infrastructure failure: on ${host}, ${reason}${held}\n`,
  );
}

const idleFailures = new Map<string, string>();

function isLeased(name: string): boolean {
  for (const local of locals.values())
    if (local.devices.includes(name) && !local.isCleaned) return true;
  return false;
}

function noteIdleFailure(name: string, phone: Phone, error: unknown): void {
  const reason =
    error instanceof Error
      ? (error.message.split("\n", 1)[0] ?? "")
      : String(error);
  if (idleFailures.get(name) !== reason)
    logLine(
      `worker: running adb -s ${phone.id} ${phone.idle.join(" ")} on idle phone ${name} failed (${reason}); it runs again in a minute`,
    );
  idleFailures.set(name, reason);
}

async function idlePhones(): Promise<void> {
  if (isPlanted("phone-idle")) return;
  for (const [name, phone] of Object.entries(phones)) {
    if (phone.idle.length === 0 || isLeased(name)) continue;
    try {
      await run(adb(), ["-s", phone.id, ...phone.idle], {
        timeout: ioTimeout(20_000),
        env: baseEnvironment(),
      });
      idleFailures.delete(name);
    } catch (error) {
      noteIdleFailure(name, phone, error);
    }
  }
}

const unreachable = new Map<string, string>();

async function reachOf(
  device: string,
  platform: string,
): Promise<string | null> {
  const phone = phones[device];
  if (phone != null)
    try {
      await tool([
        "/bin/sh",
        "-c",
        `infra() { echo "$1"; exit 1; }; ${phoneCheck(device, phone, host)}`,
      ]);
      return null;
    } catch (error) {
      return (error as { stdout?: string }).stdout?.trim() ?? String(error);
    }
  if (platform === "ios") {
    const listed = await simulators();
    const found = listed.find(({ name }) => name === device);
    return found == null || found.state.includes("unavailable")
      ? `xcrun simctl lists no available simulator named ${device} on ${host}`
      : null;
  }
  const prefix = values["device-unit"];
  if (prefix === "") return null;
  return (await isOk(tool, [
    "systemctl",
    "--user",
    "cat",
    `${prefix}${device}`,
  ]))
    ? null
    : `systemd has no unit ${prefix}${device} on ${host} to start its emulator`;
}

function heldBack(): Record<string, string> {
  const held: Record<string, string> = {};
  for (const [device, why] of unreachable)
    held[device] = `it doesn't answer: ${why}`;
  for (const [device, { reason }] of quarantine) held[device] = reason;
  for (const { devices, held: why } of locals.values())
    if (why != null) for (const device of devices) held[device] = why;
  return held;
}

async function reachIn(
  device: string,
  platform: string,
): Promise<string | null> {
  try {
    return await reachOf(device, platform);
  } catch (error) {
    return error instanceof Error
      ? (error.message.split("\n", 1)[0] ?? "")
      : String(error);
  }
}

async function checkReach(): Promise<void> {
  if (
    !(values.deployed || values["check-devices"]) ||
    isPlanted("offer-dead-device")
  )
    return;
  for (const [device, { platform }] of Object.entries(offers)) {
    if (isLeased(device)) continue;
    const why = await reachIn(device, platform);
    const was = unreachable.get(device);
    if (why == null) {
      if (was != null)
        logLine(`worker: ${device} answers again, so it's offered again`);
      unreachable.delete(device);
    } else {
      if (was == null)
        logLine(
          `worker: ${device} doesn't answer (${why}), so it isn't offered until it does`,
        );
      unreachable.set(device, why);
    }
  }
}

async function recheck(): Promise<void> {
  if (footprints.unbuilt != null) void rebuildFootprints();
  await checkReach();
  await idlePhones();
  await sweepOverlays();
  for (const [device, { lines: registered, job }] of quarantine) {
    if (job != null) {
      const { left } = await release(device, job);
      if (left.length > 0) {
        quarantine.set(device, {
          lines: registered,
          reason: left.join("; "),
          job,
        });
        continue;
      }
    }
    const { failed } = await verify(tool, registered, phoneIds);
    if (failed.length === 0) {
      quarantine.delete(device);
      logLine(`worker: ${device} passed its cleanup check again`);
    } else
      quarantine.set(device, { lines: registered, reason: failed.join("; ") });
  }
  saveQuarantine();
}

function checkServices(local: Local): void {
  for (const service of restartedServices(local)) {
    append(
      local,
      `scheduler: the ${service} service on ${host} restarted or stopped during this job, which didn't hold the ${service} exclusive: a job that restarts it must lease it with --devices ${service}, so no other job is using it\n`,
    );
    if (local.exit === 0) local.exit = 1;
  }
  for (const device of local.devices)
    if (SERVICES[device] != null) heldUntil.set(device, Date.now());
}

async function runCleanup(local: Local): Promise<void> {
  const commands = isPlanted("cleanup")
    ? []
    : lines(path.join(local.dir, "cleanup"));
  for (const command of commands) {
    try {
      await run("/bin/sh", ["-c", command], {
        timeout: ioTimeout(60_000),
        env: baseEnvironment(),
      });
      append(local, `scheduler: cleaned up: ${command}\n`);
    } catch (error) {
      append(
        local,
        `scheduler: infrastructure failure: cleaning up \`${command}\` on ${host} failed (${error instanceof Error ? error.message.split("\n", 1)[0] : String(error)}); clean it up by hand\n`,
      );
    }
  }
}

async function cleanUp(local: Local): Promise<void> {
  checkServices(local);
  local.isCleaned = true;
  try {
    await runCleanup(local);
    await releaseDevices(local);
    await verifyDevices(local);
  } catch (error) {
    if (local.devices.length === 0 || isPlanted("failed-cleanup-as-done"))
      throw error;
    const reason = `cleaning up after job ${local.id} failed: ${reasonOf(error)}`;
    for (const device of local.devices) holdDevice(local, device, reason);
    append(
      local,
      `scheduler: infrastructure failure: on ${host}, ${reason}; ${local.devices.join(", ")} stays held back until it passes\n`,
    );
  }
}

function reasonOf(error: unknown): string {
  const { stderr = "" } = error as { stderr?: string };
  const text = stderr.trim() === "" ? String(error) : stderr.trim();
  return text.split("\n", 1)[0] ?? "";
}

async function userctl(
  verb: "is-active" | "stop",
  unit: string,
  ms: number,
): Promise<{ answer: string; why: string }> {
  try {
    const { stdout } = await run("systemctl", ["--user", verb, unit], {
      timeout: ioTimeout(ms),
      ...(isPlanted("unit-without-bus") && { env: baseEnvironment() }),
    });
    return { answer: stdout.trim(), why: "it printed nothing" };
  } catch (error) {
    const { code, stdout = "" } = error as { code?: unknown; stdout?: string };
    const isAnswer =
      typeof code === "number" && !isPlanted("exit-as-no-answer");
    return { answer: isAnswer ? stdout.trim() : "", why: reasonOf(error) };
  }
}

async function whyUp(unit: string): Promise<string | null> {
  const { answer, why } = await userctl("is-active", unit, 20_000);
  if (answer === "")
    return isPlanted("no-answer-as-down")
      ? null
      : `systemctl --user didn't say whether ${unit} still runs: ${why}`;
  return ["inactive", "failed", "unknown"].includes(answer)
    ? null
    : `${unit} still runs after systemctl --user stop`;
}

function overlaysOf(device: string): Array<string> {
  const root = values["emulator-tmp"];
  if (root === "") return [];
  const dir = path.join(root, device);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.startsWith("emulator-"))
        .map((name) => path.join(dir, name))
    : [];
}

function deleteOverlays(device: string): Released {
  const found = isPlanted("no-overlay-delete") ? [] : overlaysOf(device);
  for (const file of found) rmSync(file, { force: true });
  const left = overlaysOf(device).filter((file) => found.includes(file));
  return {
    done:
      found.length > left.length
        ? [
            `deleted ${found.length - left.length} emulator overlays of ${device}`,
          ]
        : [],
    left: left.map((file) => `emulator overlay ${file} is still there`),
  };
}

async function releaseUnit(unit: string, device: string): Promise<Released> {
  if ((await whyUp(unit)) == null) return deleteOverlays(device);
  await userctl("stop", unit, 60_000);
  const left = await whyUp(unit);
  if (left != null) return { done: [], left: [left] };
  const overlays = deleteOverlays(device);
  return { done: [`stopped ${unit}`, ...overlays.done], left: overlays.left };
}

async function sweepOverlays(): Promise<void> {
  const prefix = values["device-unit"];
  if (prefix === "" || isPlanted("no-overlay-scan")) return;
  for (const [device, offer] of Object.entries(offers)) {
    if (
      offer.platform !== "android" ||
      offer.count !== 1 ||
      isLeased(device) ||
      overlaysOf(device).length === 0 ||
      (await whyUp(`${prefix}${device}`)) != null
    )
      continue;
    const { done, left } = deleteOverlays(device);
    for (const line of [...done, ...left])
      logLine(`worker: ${line}, with no emulator running`);
  }
}

type Simulator = { udid: string; name: string; state: string };

async function simulators(): Promise<Array<Simulator>> {
  const { devices } = JSON.parse(
    await tool(["xcrun", "simctl", "list", "devices", "-j"]),
  ) as { devices: Record<string, Array<Simulator>> };
  return Object.values(devices).flat();
}

async function releaseSimulators(
  device: string,
  job: number,
): Promise<Released> {
  const isOwned = (simulator: Simulator): boolean =>
    simulator.name.endsWith(`-job-${job}`) ||
    (simulator.name === device && simulator.state !== "Shutdown");
  const before = await simulators();
  const owned = before.filter((simulator) => isOwned(simulator));
  for (const { udid, name } of owned) {
    await isOk(tool, ["xcrun", "simctl", "shutdown", udid]);
    if (name !== device) await isOk(tool, ["xcrun", "simctl", "delete", udid]);
  }
  const listed = await simulators();
  const after = new Map(listed.map((simulator) => [simulator.udid, simulator]));
  const released: Released = { done: [], left: [] };
  for (const { udid, name } of owned) {
    const now = after.get(udid);
    if (name === device && now?.state !== "Shutdown")
      released.left.push(
        `simulator ${name} is still ${now?.state ?? "missing"} after simctl shutdown`,
      );
    else if (name !== device && now != null)
      released.left.push(
        `simulator ${name} (${udid}) is still there after simctl delete`,
      );
    else
      released.done.push(
        name === device
          ? `shut down simulator ${name}`
          : `deleted simulator ${name} (${udid})`,
      );
  }
  return released;
}

type Released = { done: Array<string>; left: Array<string> };

async function release(device: string, job: number): Promise<Released> {
  const prefix = values["device-unit"];
  const offer = offers[device];
  if (offer == null || Object.hasOwn(phones, device))
    return { done: [], left: [] };
  try {
    if (offer.platform === "ios") return await releaseSimulators(device, job);
    if (prefix !== "" && offer.count === 1)
      return await releaseUnit(`${prefix}${device}`, device);
  } catch (error) {
    return {
      done: [],
      left: isPlanted("failed-release-as-done")
        ? []
        : [`releasing ${device} failed: ${reasonOf(error)}`],
    };
  }
  return { done: [], left: [] };
}

async function releaseDevices(local: Local): Promise<void> {
  if (isPlanted("no-release")) return;
  for (const device of local.devices) {
    const { done, left } = await release(device, local.id);
    for (const entry of done)
      append(
        local,
        `scheduler: ${entry}, which the job that leased ${device} left behind\n`,
      );
    if (left.length === 0) continue;
    holdDevice(local, device, left.join("; "));
    append(
      local,
      `scheduler: infrastructure failure: on ${host}, ${left.join("; ")}, after the job that leased ${device} ended; ${device} stays held back until it passes\n`,
    );
  }
}

function supervise(dir: string): void {
  const file = path.join(dir, "supervised");
  try {
    writeFileSync(`${file}.tmp`, String(Math.floor(Date.now() / 1000)));
    renameSync(`${file}.tmp`, file);
  } catch {}
}

function nameLeader(local: Local): void {
  if (
    isSystemd ||
    local.leader != null ||
    local.exit != null ||
    isPlanted("unnamed-leader")
  )
    return;
  const start = leaderStart(local.pid);
  if (start == null || !isLaunchedAt(start, local.started)) return;
  local.leader = start;
  families.delete(local.dir);
  record(local);
}

const openPoll = { isLost: false };

function reportGone(local: Local): void {
  forget(local);
  openPoll.isLost = isPlanted("dropped-poll");
  if (isPlanted("silent-end")) return;
  void call(`/jobs/${local.id}/gone?${query(local)}`, {
    method: "POST",
    timeout: ioTimeout(5000),
  }).catch(() => {});
}

async function upload(local: Local): Promise<void> {
  if (local.held == null || isPlanted("stamp-held")) supervise(local.dir);
  nameLeader(local);
  enforceLimit(local);
  const isDone = await hasEnded(local);
  if (isDone && local.held == null && !local.isCleaned) await cleanUp(local);
  if (local.isFenced) {
    if (isDone) reportGone(local);
    return;
  }
  const log = path.join(local.dir, "log");
  const { size } = statSync(log);
  if (!isDone && local.offset >= size) return;
  const response =
    local.offset < size
      ? await call(
          `/jobs/${local.id}/output?${query(local, `&offset=${local.offset}`)}`,
          { body: chunk(log, local.offset, size), timeout: ioTimeout(30_000) },
        )
      : await call(`/jobs/${local.id}/exit?${query(local)}`, {
          body: {
            exit: local.exit,
            size,
            peak: local.peak,
            cpu: local.cpu,
            load: local.load,
            recovered: local.recovered,
            killed: local.killed,
            used: usedWorkers(local),
            plan: plannedDurations(local),
          },
          timeout: ioTimeout(30_000),
        });
  link.contact = Date.now();
  if (response.status === 410) {
    stop(local);
    local.isFenced = true;
    if (local.held != null) keep(local);
    return;
  }
  const { uploaded } = (await response.json()) as { uploaded?: number };
  if (uploaded != null) local.offset = uploaded;
  else if (response.ok) settle(local);
}

function settle(local: Local): void {
  if (local.held != null && !isPlanted("free-held")) {
    keep(local);
    return;
  }
  void measureCheckout(local);
  forget(local);
}

function runningSteps(local: Local): Array<string> {
  const file = path.join(local.dir, "report");
  if (!existsSync(file) || isPlanted("no-step")) return [];
  const running = new Set<string>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [key, value = ""] = line.trim().split("=", 2);
    if (key === "step") running.add(value);
    else if (key === "done") running.delete(value);
  }
  return [...running];
}

function usedWorkers(local: Local): number | null {
  const file = path.join(local.dir, "report");
  if (!existsSync(file) || isPlanted("no-report")) return null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [key, value = ""] = line.trim().split("=", 2);
    if (key !== "workers") continue;
    const count = Number(value);
    if (/^\d+$/.test(value) && count > 0) return count;
    logLine(
      `worker: job ${local.id} reported workers=${value} in NATIVIUM_JOB_REPORT, not a positive whole number, so its fit sample uses the count it was given`,
    );
  }
  return null;
}

function plannedDurations(local: Local): Array<number> | null {
  const file = path.join(local.dir, "report");
  if (!existsSync(file) || isPlanted("no-plan")) return null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.startsWith("plan=")) continue;
    try {
      const plan = JSON.parse(line.slice("plan=".length)) as unknown;
      if (Array.isArray(plan)) return plan as Array<number>;
    } catch {}
  }
  return null;
}

function abandon(): void {
  const lost = Date.now() - link.contact;
  if (isPlanted("abandon") || lost <= OUTAGE + CLIENT_TTL) return;
  for (const local of locals.values()) {
    if (local.isStopping || local.exit != null) continue;
    append(
      local,
      `\nscheduler: infrastructure failure: ${host} lost the scheduler coordinator for ${Math.round(lost / 1000 / scale)} s, longer than job ${local.id}'s client waits for it; stopping the job\n`,
    );
    stop(local);
  }
}

interface Regranted {
  memory: number;
  workers: number;
  critical: number | null;
  reserved: number;
  borrowed: number;
}

function raise(local: Local, memory: number): void {
  if (memory <= local.memory) return;
  local.memory = memory;
  if (
    isSystemd &&
    (jobsSlice === "" || isPlanted("slice-job-cap")) &&
    !isPlanted("no-memory-cap")
  )
    spawnSync(
      "systemctl",
      [
        "--user",
        "set-property",
        "--runtime",
        local.unit,
        `MemoryMax=${capOf(memory)}M`,
      ],
      { ...bounded(5000), stdio: "ignore" },
    );
  save(local);
}

function offer(local: Local, { memory, workers }: Regranted): void {
  const file = path.join(local.dir, "regrant");
  writeFileSync(`${file}.next`, `memory=${memory} workers=${workers}\n`);
  renameSync(`${file}.next`, file);
}

function regrantLine(local: Local, granted: Regranted): string {
  const sized = `scheduler: job ${local.id} regranted ${granted.memory} MB, ${granted.workers} workers, from its plan (critical ${granted.critical ?? "unknown"})`;
  return local.label === "gate"
    ? `${sized}: ${granted.reserved} MB from the reservation, ${granted.borrowed} MB borrowed\n`
    : `${sized}\n`;
}

function isStarted(local: Local): boolean {
  return usedWorkers(local) != null && !isPlanted("regrant-after-start");
}

async function regrantFrom(local: Local): Promise<void> {
  if (local.regrant !== "pending" || local.exit != null) return;
  const plan = plannedDurations(local);
  if (plan == null) return;
  local.regrant = "asked";
  if (isStarted(local)) return;
  try {
    const response = await call("/regrant", {
      body: { name, id: local.id, attempt: local.attempt, plan },
      timeout: ioTimeout(20_000),
    });
    if (!response.ok) {
      append(
        local,
        `scheduler: job ${local.id} runs on its first grant: the coordinator answered its regrant with HTTP ${response.status}\n`,
      );
      return;
    }
    const granted = (await response.json()) as Regranted;
    if (isPlanted("regrant-before-raise")) {
      offer(local, granted);
      setTimeout(raise, 1000, local, granted.memory);
    } else {
      raise(local, granted.memory);
      offer(local, granted);
    }
    append(local, regrantLine(local, granted));
  } catch (error) {
    append(
      local,
      `scheduler: job ${local.id} runs on its first grant: asking the coordinator to regrant failed: ${String(error)}\n`,
    );
  }
}

async function uploads(): Promise<void> {
  for (;;) {
    abandon();
    for (const local of locals.values()) {
      void regrantFrom(local);
      try {
        await upload(local);
      } catch {}
    }
    await delay(Math.max(10, seconds(0.5)));
  }
}

type Usage = Record<
  string,
  { size: number; end: number; commit: string | null }
>;

const usageFile = path.join(values.root, "checkouts.json");
const BUILD_OUTPUT = new Set(["target", "dist", ".nativium"]);
const RECLAIM_EVERY = seconds(600);
const reclaim = {
  isRunning: false,
  last: 0,
  total: 0,
  held: [] as Array<string>,
};
const reclaimed: Array<{ checkout: string; size: number; at: number }> = [];
const measured: Array<{ id: number; disk: number }> = [];

function usage(): Usage {
  try {
    return JSON.parse(readFileSync(usageFile, "utf8")) as Usage;
  } catch {
    return {};
  }
}

function saveUsage(name: string, entry: Usage[string]): void {
  writeFileSync(usageFile, JSON.stringify({ ...usage(), [name]: entry }));
}

async function sizeOf(paths: Array<string>): Promise<number | null> {
  if (paths.length === 0) return 0;
  try {
    const { stdout } = await run("nice", ["-n", "19", "du", "-sk", ...paths], {
      timeout: ioTimeout(120_000),
      maxBuffer: 16 * 1024 * 1024,
    });
    let kilobytes = 0;
    for (const row of stdout.split("\n"))
      kilobytes += Number(row.split("\t", 1)[0] ?? 0) || 0;
    return kilobytes / 1024;
  } catch {
    return null;
  }
}

function checkouts(): Array<string> {
  if (!existsSync(values.checkouts)) return [];
  return readdirSync(values.checkouts, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name);
}

async function measureCheckout(local: Local): Promise<void> {
  if (local.checkout == null) return;
  const dir = path.join(values.checkouts, local.checkout);
  if (!existsSync(dir)) return;
  const before = usage()[local.checkout];
  const size = await sizeOf([dir]);
  if (size == null) return;
  saveUsage(local.checkout, {
    size,
    end: Date.now(),
    commit: local.commit ?? before?.commit ?? null,
  });
  if (before != null)
    measured.push({ id: local.id, disk: Math.max(0, size - before.size) });
}

function isInUse(name: string): boolean {
  for (const { checkout } of locals.values())
    if (checkout === name) return true;
  return false;
}

function isTaken(name: string): boolean {
  return isInUse(name) || reclaim.held.includes(name);
}

async function baseline(): Promise<void> {
  for (const name of checkouts()) {
    if (usage()[name] != null || isInUse(name)) continue;
    const dir = path.join(values.checkouts, name);
    const size = await sizeOf([dir]);
    if (size == null) continue;
    saveUsage(name, { size, end: statSync(dir).mtimeMs, commit: null });
  }
}

function diskNow(): { free: number; total: number } | undefined {
  const fake = process.env.NATIVIUM_SCHEDULER_TEST_DISK;
  if (fake != null && process.env.NATIVIUM_SCHEDULER_TEST_RUN != null) {
    if (!existsSync(fake)) return undefined;
    const [free = 0, total = 0, unit = 1] = readFileSync(fake, "utf8")
      .trim()
      .split(/\s+/)
      .map(Number);
    return { free: Math.round(free + reclaim.total * unit), total };
  }
  let dir = values.checkouts;
  while (!existsSync(dir)) dir = path.dirname(dir);
  const { bavail, blocks, bsize } = statfsSync(dir);
  return {
    free: Math.round((bavail * bsize) / 1e6),
    total: Math.round((blocks * bsize) / 1e6),
  };
}

async function git(dir: string, args: Array<string>): Promise<string> {
  const { stdout } = await run("git", ["-C", dir, ...args], {
    timeout: ioTimeout(60_000),
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

async function isInMirror(commit: string): Promise<boolean> {
  try {
    await git(values.mirror, ["cat-file", "-e", commit]);
    return true;
  } catch {
    return false;
  }
}

async function keeps(
  dir: string,
  recorded: string | null,
): Promise<string | null> {
  const changed = isPlanted("reclaim-unclean")
    ? ""
    : await git(dir, [
        "--no-optional-locks",
        "status",
        "--porcelain",
        "--untracked-files=all",
      ]);
  if (changed.trim() !== "") return "it has uncommitted or untracked changes";
  const branches = await git(dir, [
    "for-each-ref",
    "--format=%(objectname)",
    "refs/heads",
  ]);
  const tips = branches.split("\n").filter(Boolean);
  try {
    const head = await git(dir, ["rev-parse", "HEAD"]);
    tips.push(head.trim());
  } catch {}
  if (isPlanted("reclaim-unpushed")) return null;
  for (const tip of tips)
    if (tip !== recorded && !(await isInMirror(tip)))
      return `it has commit ${tip.slice(0, 12)}, which no client pushed`;
  return null;
}

async function buildOutput(dir: string): Promise<Array<string>> {
  const listed = await git(dir, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "-z",
  ]);
  return listed
    .split("\0")
    .filter((entry) => entry.endsWith("/"))
    .filter((entry) => BUILD_OUTPUT.has(path.basename(entry)))
    .map((entry) => path.join(dir, entry));
}

function lastUse(known: Usage, name: string): number {
  return (
    known[name]?.end ?? statSync(path.join(values.checkouts, name)).mtimeMs
  );
}

async function reclaimOne(name: string, known: Usage): Promise<void> {
  const dir = path.join(values.checkouts, name);
  const kept = await keeps(dir, known[name]?.commit ?? null);
  if (kept != null) {
    logLine(`worker: kept checkout ${name} out of reclaim: ${kept}`);
    return;
  }
  const outputs = await buildOutput(dir);
  if (outputs.length === 0) return;
  const size = (await sizeOf(outputs)) ?? 0;
  if (isTaken(name) && !isPlanted("reclaim-taken")) return;
  for (const output of outputs)
    rmSync(output, { recursive: true, force: true });
  rmSync(warmStamp(name), { force: true });
  const left = known[name];
  if (left != null)
    saveUsage(name, { ...left, size: Math.max(0, left.size - size) });
  reclaim.total += size;
  reclaimed.push({ checkout: name, size, at: Date.now() });
  logLine(
    `worker: reclaimed ${Math.round(size)} MB of build output from checkout ${name}: ${outputs.map((output) => path.relative(dir, output)).join(", ")}`,
  );
}

async function reclaimTo(target: number): Promise<void> {
  reclaim.isRunning = true;
  try {
    const known = usage();
    const ordered = checkouts().toSorted(
      (left, right) => lastUse(known, left) - lastUse(known, right),
    );
    for (const name of ordered) {
      const free = diskNow()?.free ?? 0;
      if (free >= target && !isPlanted("reclaim-past-low")) break;
      if (isTaken(name)) continue;
      try {
        await reclaimOne(name, known);
      } catch (error) {
        logLine(
          `worker: couldn't reclaim checkout ${name}: ${error instanceof Error ? (error.message.split("\n", 1)[0] ?? "") : String(error)}`,
        );
      }
    }
  } finally {
    reclaim.isRunning = false;
    reclaim.last = Date.now();
  }
}

const startup = {
  isReady: false,
  began: Date.now(),
  checks: new AbortController(),
};

async function pollOnce(): Promise<void> {
  if (isPlanted("poll-sample")) await sample();
  const active = [...locals.values()].filter((local) => !local.isFenced);
  const sent = reclaimed.length;
  const samples = measured.length;
  const response = await call("/poll", {
    body: {
      name,
      host,
      remote: values.remote ?? `${host}:${path.relative(home, values.mirror)}`,
      cpus,
      dims,
      toolchain: machine.toolchain,
      devices: offers,
      quarantined: heldBack(),
      parts,
      optional: values["gate-optional"].split(",").filter(Boolean),
      floor: Number(values["agent-floor"]),
      slots,
      capacity,
      level: level(),
      disk: diskNow(),
      reclaimed: reclaimed.slice(0, sent),
      measured: measured.slice(0, samples),
      running: active.map(({ id, attempt, memory, peak, live, limit }) => ({
        id,
        attempt,
        memory,
        peak,
        live,
        limit,
      })),
      stopping: [...locals.values()]
        .filter((local) => local.isFenced || local.isStopping)
        .map(({ id, attempt, memory, checkout, held, heldAt }) => ({
          id,
          attempt,
          ...(memory > 0 && { memory }),
          checkout,
          ...(held != null && { why: held, since: heldAt }),
        })),
      accepting: startup.isReady && active.length < slots,
      ready: startup.isReady,
    },
    timeout: ioTimeout(20_000, HEARTBEAT),
    cancel: startup.isReady ? null : startup.checks.signal,
  });
  if (!response.ok) throw new Error(`poll: HTTP ${response.status}`);
  if (openPoll.isLost) {
    openPoll.isLost = false;
    throw new Error("poll: its answer was lost");
  }
  if (!link.isConnected && startup.isReady) {
    logLine(`worker: connected to ${settings().url}`);
    link.isConnected = true;
  }
  link.contact = Date.now();
  const {
    stop: stops,
    run,
    reclaim: order,
    refused,
  } = (await response.json()) as {
    stop: Array<{ id: number; attempt: number }>;
    run: Array<Dispatched>;
    reclaim?: { target: number; held: Array<string> } | null;
    refused?: string;
  };
  if (refused != null) {
    logLine(`worker: refused: ${refused}`);
    process.exit(75);
  }
  reclaimed.splice(0, sent);
  measured.splice(0, samples);
  if (order != null) reclaim.held = order.held;
  if (
    order != null &&
    !reclaim.isRunning &&
    Date.now() - reclaim.last >= RECLAIM_EVERY
  )
    void reclaimTo(order.target);
  for (const { id, attempt } of stops) {
    const local = locals.get(`${id}-${attempt}`);
    if (local != null) stop(local);
  }
  for (const job of run) start(job);
}

async function polls(): Promise<void> {
  for (;;) {
    try {
      await pollOnce();
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError"))
        await delay(Math.max(10, seconds(2)));
    }
  }
}

function pruneSnapshots(): void {
  try {
    if (!existsSync(values.mirror))
      execFileSync("git", ["init", "-q", "--bare", values.mirror]);
    const listed = execFileSync(
      "git",
      [
        "-C",
        values.mirror,
        "for-each-ref",
        "--format=%(refname) %(committerdate:unix)",
        "refs/snapshots",
      ],
      { encoding: "utf8" },
    );
    const old = listed
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .filter(([, time]) => Date.now() / 1000 - Number(time) > 2 * 86_400)
      .map(([ref]) => `delete ${ref}\n`)
      .join("");
    if (old !== "")
      execFileSync("git", ["-C", values.mirror, "update-ref", "--stdin"], {
        input: old,
      });
  } catch {}
}

await restore();
if (isPlanted("pid-after-restore")) writeFileSync(pidFile, String(process.pid));
async function ready(): Promise<void> {
  pruneSnapshots();
  await probe();
  await checkReach();
  startup.isReady = true;
  if (!isPlanted("held-startup-poll")) startup.checks.abort();
  logLine(
    `worker: ready after ${Math.round((Date.now() - startup.began) / 1000)} s of startup checks, so it takes new jobs`,
  );
}
if (isPlanted("probe-before-poll")) await ready();
else void ready();
setInterval(() => void probe(), 600_000).unref();
setInterval(pruneSnapshots, 3_600_000).unref();
setInterval(() => {
  void recheck().catch((error: unknown) => {
    if (isPlanted("recheck-ends-worker")) throw error;
    logLine(
      `worker: its check of held devices failed and runs again in a minute: ${reasonOf(error)}`,
    );
  });
}, seconds(60)).unref();
void sweepOverlays();
void baseline();
logLine(
  `scheduler worker ${name} on ${host} (${values.dims}, ${slots} slots, ${capacity} MB, ${values.supervisor})`,
);
await Promise.all([polls(), uploads()]);
