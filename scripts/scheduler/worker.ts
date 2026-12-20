#!/usr/bin/env node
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
  realpathSync,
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
import {
  call,
  CLIENT_TTL,
  HEARTBEAT,
  heavyCapacity,
  INFRASTRUCTURE,
  ioTimeout,
  isPlanted,
  OUTAGE,
  quote,
  RUN_LIMITS,
  scale,
  seconds,
  settings,
  strictArgs,
  usageExit,
} from "./shared.ts";

type Local = {
  id: number;
  attempt: number;
  dir: string;
  pid: number;
  unit: string;
  offset: number;
  isStopping: boolean;
  isFenced: boolean;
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
const isPrivate = !values.deployed && !values.harness;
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
const isDirect = !isPrivate || isPlanted("private-direct");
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
const quarantine = new Map<
  string,
  { lines: Array<string>; reason: string; job?: number }
>(
  existsSync(quarantined)
    ? (JSON.parse(readFileSync(quarantined, "utf8")) as Array<
        [string, { lines: Array<string>; reason: string; job?: number }]
      >)
    : [],
);
const jobs = path.join(values.root, "jobs");
const TMP_ROOT = process.platform === "darwin" ? "/private/tmp" : "/var/tmp";
const TMP_PREFIX = `nvj-${createHash("sha256").update(jobs).digest("hex").slice(0, 6)}-`;

function mountsUnder(dir: string): Array<string> {
  let real: string;
  try {
    real = realpathSync(dir);
  } catch {
    return [];
  }
  const listed = spawnSync("mount", [], { encoding: "utf8", timeout: 10_000 });
  return [...listed.stdout.matchAll(/ on (.+?) (?:\(|type )/g)]
    .map(([, point = ""]) => point)
    .filter((point) => point.startsWith(`${real}/`))
    .toSorted((left, right) => right.length - left.length);
}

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
    console.warn(
      `worker: couldn't remove ${target}, so it stays: ${String(error)}`,
    );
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
const SETUP: JobSetup = {
  tmp: tmpOf("<id>-<attempt>"),
  tmpMode: 0o700,
  supervisor: values.supervisor,
  slice: jobsSlice,
  sliceMemory,
  swap: 0,
  killMode: isPlanted("process-tree") ? "process" : "control-group",
  stopGrace: seconds(20),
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
  execFileSync("systemctl", [
    "--user",
    "set-property",
    "--runtime",
    jobsSlice,
    `MemoryMax=${SETUP.sliceMemory > 0 ? `${SETUP.sliceMemory}M` : "infinity"}`,
    `MemorySwapMax=${SETUP.swap}`,
  ]);
const PER_JOB_ENV = [
  ...(isPlanted("job-env-per-job") ? [] : ["NATIVIUM_SCHEDULER_JOB"]),
  "NATIVIUM_JOB_ENV",
  "NATIVIUM_JOB_MEMORY_MB",
  "NATIVIUM_JOB_WORKERS",
  "NATIVIUM_JOB_FIT",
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
const run = promisify(execFile);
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
  return [
    `mkdir -p ${quote(values.checkouts)}`,
    `[ -d ${quote(path.join(dir, ".git"))} ] || git init -q ${quote(dir)} || infra "creating the checkout ${dir} on ${host} failed; check the disk there (df -h)"`,
    `cd ${quote(dir)} || infra "no checkout at ${dir} on ${host}"`,
    `git fetch -q ${quote(values.mirror)} refs/snapshots/${commit} && git checkout -qf ${commit} && git clean -fdq || infra "checking out ${commit} in ${dir} on ${host} failed for job ${job.id}; check the disk there (df -h) and that the client pushed the snapshot"`,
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
    ...(isDirect
      ? job.env
      : Object.fromEntries(
          Object.entries(job.env).filter(
            ([key]) => !/^(?:SN_HEAVY_|NATIVIUM_SCHEDULER_)/.test(key),
          ),
        )),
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
    ...(isDirect && { NATIVIUM_SCHEDULER_ADMITTED: "1" }),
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
  if (isDirect) lines.push(`exec ${nice}${command}`);
  else
    lines.push(
      `[ -f scripts/heavy.ts ] || { echo "refused: worker ${name} is private (not started by install.ts), so it runs each job under its checkout's scripts/heavy.ts at agent class, and ${job.checkout == null ? "this job has no checkout" : `checkout ${job.checkout} has no scripts/heavy.ts`}"; exit 2; }`,
      `exec ${nice}node scripts/heavy.ts${job.memory > 0 ? ` --mem=${job.memory}` : ""} ${command}`,
    );
  return `${lines.join("\n")}\n`;
}

function launcher(): string {
  const pause = Math.max(0.05, scale);
  const misses = isPlanted("no-restart-grace")
    ? 0
    : Math.ceil(RESTART_GRACE / 1000 / pause);
  const watch = isPlanted("unbound")
    ? ""
    : `  if kill -0 "$(cat ${quote(pidFile)} 2>/dev/null)" 2>/dev/null; then missed=0; else missed=$((missed + 1)); [ $missed -gt ${misses} ] && kill -KILL 0; fi\n`;
  return `sh -c 'sh run.sh; status=$?; times > times; exit $status' &\njob=$!\nmissed=0\nwhile kill -0 $job 2>/dev/null; do\n${watch}  sleep ${pause}\ndone\nwait $job\necho $? > exit.tmp && mv exit.tmp exit\n`;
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
    execFileSync("systemd-run", [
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
    ]);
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
    `echo $$ > launch.pid\nexec /usr/bin/env -i ${environment.join(" ")} /bin/sh launch.sh ${quote(unit)} >> log 2>&1 < /dev/null\n`,
  );
  const remote = `start ${dir}`;
  const child = spawn(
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
    {
      cwd: dir,
      detached: true,
      stdio: ["ignore", "ignore", openSync(path.join(dir, "ssh.log"), "a")],
      env: baseEnvironment(),
    },
  );
  child.on("error", () => {});
  child.unref();
  const deadline = Date.now() + seconds(10);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (!existsSync(pidFile) && Date.now() < deadline)
    Atomics.wait(pause, 0, 0, 20);
  const pid = existsSync(pidFile)
    ? Number(readFileSync(pidFile, "utf8").trim())
    : 0;
  if (pid === 0)
    writeFileSync(
      path.join(dir, "log"),
      `infrastructure failure: ssh to localhost with ${key} didn't start the job on ${host}: ${existsSync(path.join(dir, "ssh.log")) ? readFileSync(path.join(dir, "ssh.log"), "utf8").trim() : "no output"}; check ssh -i ${key} localhost true there\n`,
      { flag: "a" },
    );
  return pid;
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
  const services = isPlanted("late-services") ? null : serviceIds();
  const local: Local = {
    id: job.id,
    attempt: job.attempt,
    dir,
    pid: launch(dir, unit, budget, tierOf(job).weight),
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
    services: services ?? laterServiceIds(),
    regrant: isRegranted(job) ? "pending" : null,
  };
  writeFileSync(path.join(dir, "local.json"), JSON.stringify(local));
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

function laterServiceIds(): Record<string, string | null> {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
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

function didSignalTree(local: Local, signal: NodeJS.Signals | 0): boolean {
  return didSignal(isPlanted("process-tree") ? local.pid : -local.pid, signal);
}

function isUnitActive(unit: string): boolean {
  try {
    const state = execFileSync(
      "systemctl",
      ["--user", "show", "--property=ActiveState", "--value", unit],
      { encoding: "utf8" },
    ).trim();
    return ["active", "activating", "deactivating", "reloading"].includes(
      state,
    );
  } catch {
    return false;
  }
}

type Listed = {
  pid: number;
  parent: number;
  group: number;
  rss: number;
  cpu: number;
  command: string;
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

function listProcesses(): Array<Listed> {
  try {
    const listed = execFileSync(
      "ps",
      ["-A", "-o", "pid=,ppid=,pgid=,rss=,time=,command="],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const processes: Array<Listed> = [];
    for (const line of listed.split("\n")) {
      const match =
        /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s(.*)$/.exec(line);
      if (match != null)
        processes.push({
          pid: Number(match[1]),
          parent: Number(match[2]),
          group: Number(match[3]),
          rss: Number(match[4]) / 1024,
          cpu: cpuSeconds(match[5] ?? "0"),
          command: match[6] ?? "",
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
  if result == 0 { print(pid, info.ri_phys_footprint) }
}
`;

function footprintTool(): string | null {
  if (isSystemd || process.platform !== "darwin") return null;
  const digest = createHash("sha256")
    .update(FOOTPRINT_SOURCE)
    .digest("hex")
    .slice(0, 16);
  const folder = path.join(os.tmpdir(), "nativium-footprint", digest);
  const tool = path.join(folder, "nativium-footprint");
  if (existsSync(tool)) return tool;
  const building = `${folder}-${process.pid}`;
  try {
    mkdirSync(building, { recursive: true });
    writeFileSync(path.join(building, "footprint.swift"), FOOTPRINT_SOURCE);
    execFileSync(
      "xcrun",
      [
        "swiftc",
        "-O",
        path.join(building, "footprint.swift"),
        "-o",
        path.join(building, "nativium-footprint"),
      ],
      { stdio: "ignore" },
    );
    renameSync(building, folder);
    return tool;
  } catch (error) {
    if (existsSync(tool)) return tool;
    console.warn(
      `worker: can't build the footprint tool, so Mac jobs count resident memory: ${String(error)}`,
    );
    return null;
  } finally {
    rmSync(building, { recursive: true, force: true });
  }
}

const footprints = footprintTool();

function physical(processes: Array<Listed>): Array<Listed> {
  if (footprints == null || isPlanted("rss-peak")) return processes;
  const values = new Map<number, number>();
  try {
    const listed = execFileSync(footprints, {
      input: processes.map(({ pid }) => pid).join("\n"),
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    for (const line of listed.split("\n")) {
      const [pid, bytes] = line.split(" ", 2);
      if (bytes != null) values.set(Number(pid), Number(bytes) / 1_048_576);
    }
  } catch {
    return processes;
  }
  return processes.map((listed) => ({
    ...listed,
    rss: values.get(listed.pid) ?? 0,
  }));
}

function groupMemory(processes: Array<Listed>): Map<number, number> {
  const groups = new Map<number, number>();
  for (const { group, rss } of processes)
    groups.set(group, (groups.get(group) ?? 0) + rss);
  return groups;
}

function deviceGroups(local: Local, processes: Array<Listed>): Set<number> {
  const owned = new Set<number>();
  const file = path.join(local.dir, "devices");
  if (!existsSync(file)) return owned;
  const markers = lines(file)
    .map((line) => deviceMarker(line))
    .filter((marker) => marker != null);
  for (const { group, command } of processes)
    if (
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

const deviceCpu = new Map<Local, CpuSeen>();

const treeCpu = new Map<Local, CpuSeen>();

function trackCpu(
  usage: Map<Local, CpuSeen>,
  local: Local,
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

function unitMemory(unit: string): number {
  try {
    if (isPlanted("cache-peak")) {
      const bytes = execFileSync(
        "systemctl",
        ["--user", "show", "--property=MemoryCurrent", "--value", unit],
        { encoding: "utf8" },
      ).trim();
      return /^\d+$/.test(bytes) ? Number(bytes) / 1024 / 1024 : 0;
    }
    const group =
      cgroups.get(unit) ??
      execFileSync(
        "systemctl",
        ["--user", "show", "--property=ControlGroup", "--value", unit],
        { encoding: "utf8" },
      ).trim();
    if (group !== "") cgroups.set(unit, group);
    return cgroupMemory(group);
  } catch {
    return 0;
  }
}

function treeOf(root: number, processes: Array<Listed>): Array<Listed> {
  const children = Map.groupBy(processes, ({ parent }) => parent);
  const counted = new Map<number, Listed>();
  const pending = processes.filter(
    ({ pid, group }) => pid === root || group === root,
  );
  for (let next = pending.pop(); next != null; next = pending.pop()) {
    if (counted.has(next.pid)) continue;
    counted.set(next.pid, next);
    pending.push(...(children.get(next.pid) ?? []));
  }
  return [...counted.values()];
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

function sample(): void {
  const running: Array<Local> = [];
  for (const local of locals.values())
    if (local.exit == null) running.push(local);
  if (running.length === 0) return;
  const processes = physical(listProcesses());
  const groups = groupMemory(processes);
  for (const local of running) {
    const tree = isSystemd ? [] : treeOf(local.pid, processes);
    if (!isPlanted("no-tree-cpu")) trackCpu(treeCpu, local, tree, true);
    const own = isSystemd
      ? unitMemory(local.unit)
      : treeMemory(tree, local.pid, processes);
    const owned = deviceGroups(local, processes);
    if (!isPlanted("device-cpu"))
      trackCpu(
        deviceCpu,
        local,
        processes.filter(({ group }) => owned.has(group)),
        false,
      );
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
  const used = unitMemory(local.unit) + (deviceUse.get(local) ?? 0);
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

function finalSample(local: Local): void {
  if (isPlanted("stop-unsampled")) return;
  if (isSystemd) {
    sampleUnit(local);
    return;
  }
  const processes = physical(listProcesses());
  if (!isPlanted("no-tree-cpu"))
    trackCpu(treeCpu, local, treeOf(local.pid, processes), true);
  const owned = deviceGroups(local, processes);
  trackCpu(
    deviceCpu,
    local,
    processes.filter(({ group }) => owned.has(group)),
    false,
  );
}

const isSampled = !isPlanted("no-periodic-sample");
if (isSystemd && isSampled && !isPlanted("slow-peak"))
  setInterval(sampleUnits, 50).unref();
if (isSampled && !isPlanted("poll-sample"))
  setInterval(sample, Math.max(200, seconds(1))).unref();

function isTreeAlive(local: Local): boolean {
  if (!isSystemd && local.isStopping && isPlanted("early-release"))
    return didSignal(local.pid, 0);
  return isSystemd ? isUnitActive(local.unit) : didSignalTree(local, 0);
}

function stop(local: Local): void {
  if (local.isStopping) return;
  local.isStopping = true;
  finalSample(local);
  if (isSystemd) {
    spawn("systemctl", ["--user", "stop", local.unit], { stdio: "ignore" }).on(
      "error",
      () => {},
    );
    return;
  }
  didSignalTree(local, "SIGTERM");
  if (!isPlanted("no-hard-stop"))
    setTimeout(didSignalTree, SETUP.stopGrace, local, "SIGKILL").unref();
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

function hasEnded(local: Local): boolean {
  if (local.exit != null) return true;
  const exitFile = path.join(local.dir, "exit");
  if (!isSystemd && existsSync(exitFile)) didSignalTree(local, "SIGKILL");
  if (isTreeAlive(local)) return false;
  local.cpu = ownCpu(local) + usedCpu(deviceCpu.get(local));
  local.load = isPlanted("no-end-load") ? null : (os.loadavg()[0] ?? null);
  if (local.isTimedOut) {
    local.exit = isPlanted("limit-exit") ? 124 : INFRASTRUCTURE;
    return true;
  }
  if (existsSync(exitFile)) {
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
      { encoding: "utf8" },
    );
    const journal = execFileSync(
      "journalctl",
      ["--user", "--unit", local.unit, "--lines=50", "--no-pager", "--quiet"],
      { encoding: "utf8" },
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
  deviceCpu.delete(local);
  treeCpu.delete(local);
  unitCpu.delete(local);
  cgroups.delete(local.unit);
  removeTree(local.dir);
  removeTree(tmpOf(`${local.id}-${local.attempt}`));
}

function restore(): void {
  mkdirSync(jobs, { recursive: true });
  for (const key of readdirSync(jobs)) {
    try {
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
      locals.set(key, {
        ...local,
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
        isStopping: false,
      });
    } catch {
      removeTree(path.join(jobs, key));
    }
  }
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
  writeFileSync(path.join(local.dir, "local.json"), JSON.stringify(local));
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
  for (const device of local.devices)
    quarantine.set(device, { lines: registered, reason });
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
    console.warn(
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
        console.warn(`worker: ${device} answers again, so it's offered again`);
      unreachable.delete(device);
    } else {
      if (was == null)
        console.warn(
          `worker: ${device} doesn't answer (${why}), so it isn't offered until it does`,
        );
      unreachable.set(device, why);
    }
  }
}

async function recheck(): Promise<void> {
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
      console.warn(`worker: ${device} passed its cleanup check again`);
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

async function cleanUp(local: Local): Promise<void> {
  checkServices(local);
  local.isCleaned = true;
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
  await releaseDevices(local);
  await verifyDevices(local);
}

async function isUnitUp(unit: string): Promise<boolean> {
  try {
    const { stdout } = await run("systemctl", ["--user", "is-active", unit], {
      timeout: ioTimeout(20_000),
      env: baseEnvironment(),
    });
    return ["active", "activating", "deactivating"].includes(stdout.trim());
  } catch (error) {
    const out = (error as { stdout?: string }).stdout?.trim() ?? "";
    return ["active", "activating", "deactivating"].includes(out);
  }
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
  if (await isUnitUp(unit))
    try {
      await run("systemctl", ["--user", "stop", unit], {
        timeout: ioTimeout(60_000),
        env: baseEnvironment(),
      });
    } catch {}
  else return deleteOverlays(device);
  if (await isUnitUp(unit))
    return {
      done: [],
      left: [`${unit} still runs after systemctl --user stop`],
    };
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
      (await isUnitUp(`${prefix}${device}`))
    )
      continue;
    const { done, left } = deleteOverlays(device);
    for (const line of [...done, ...left])
      console.warn(`worker: ${line}, with no emulator running`);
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
  if (offer.platform === "ios") return releaseSimulators(device, job);
  if (prefix !== "" && offer.count === 1)
    return releaseUnit(`${prefix}${device}`, device);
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
    quarantine.set(device, {
      lines: [],
      reason: left.join("; "),
      job: local.id,
    });
    saveQuarantine();
    append(
      local,
      `scheduler: infrastructure failure: on ${host}, ${left.join("; ")}, after the job that leased ${device} ended; ${device} stays held back until it passes\n`,
    );
  }
}

async function upload(local: Local): Promise<void> {
  enforceLimit(local);
  const isDone = hasEnded(local);
  if (isDone && !local.isCleaned) await cleanUp(local);
  if (local.isFenced) {
    if (isDone) forget(local);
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
    return;
  }
  const { uploaded } = (await response.json()) as { uploaded?: number };
  if (uploaded != null) local.offset = uploaded;
  else if (response.ok) {
    void measureCheckout(local);
    forget(local);
  }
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
    console.warn(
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
      { stdio: "ignore" },
    );
  writeFileSync(path.join(local.dir, "local.json"), JSON.stringify(local));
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
const reclaim = { isRunning: false, last: 0, total: 0 };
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
    : await git(dir, ["status", "--porcelain", "--untracked-files=all"]);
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
    console.warn(`worker: kept checkout ${name} out of reclaim: ${kept}`);
    return;
  }
  const outputs = await buildOutput(dir);
  if (outputs.length === 0) return;
  const size = (await sizeOf(outputs)) ?? 0;
  for (const output of outputs)
    rmSync(output, { recursive: true, force: true });
  rmSync(warmStamp(name), { force: true });
  const left = known[name];
  if (left != null)
    saveUsage(name, { ...left, size: Math.max(0, left.size - size) });
  reclaim.total += size;
  reclaimed.push({ checkout: name, size, at: Date.now() });
  console.warn(
    `worker: reclaimed ${Math.round(size)} MB of build output from checkout ${name}: ${outputs.map((output) => path.relative(dir, output)).join(", ")}`,
  );
}

async function reclaimTo(target: number, held: Array<string>): Promise<void> {
  reclaim.isRunning = true;
  try {
    const busy = new Set(held);
    for (const local of locals.values())
      if (local.checkout != null) busy.add(local.checkout);
    const known = usage();
    const ordered = checkouts().toSorted(
      (left, right) => lastUse(known, left) - lastUse(known, right),
    );
    for (const name of ordered) {
      const free = diskNow()?.free ?? 0;
      if (free >= target && !isPlanted("reclaim-past-low")) break;
      if (busy.has(name)) continue;
      try {
        await reclaimOne(name, known);
      } catch (error) {
        console.warn(
          `worker: couldn't reclaim checkout ${name}: ${error instanceof Error ? (error.message.split("\n", 1)[0] ?? "") : String(error)}`,
        );
      }
    }
  } finally {
    reclaim.isRunning = false;
    reclaim.last = Date.now();
  }
}

async function pollOnce(): Promise<void> {
  if (isPlanted("poll-sample")) sample();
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
      running: active.map(({ id, attempt, peak, live, limit }) => ({
        id,
        attempt,
        peak,
        live,
        limit,
      })),
      accepting: active.length < slots,
    },
    timeout: ioTimeout(20_000, HEARTBEAT),
  });
  if (!response.ok) throw new Error(`poll: HTTP ${response.status}`);
  if (!link.isConnected) console.warn(`worker: connected to ${settings().url}`);
  link.isConnected = true;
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
    console.warn(`worker: refused: ${refused}`);
    process.exit(75);
  }
  reclaimed.splice(0, sent);
  measured.splice(0, samples);
  if (
    order != null &&
    !reclaim.isRunning &&
    Date.now() - reclaim.last >= RECLAIM_EVERY
  )
    void reclaimTo(order.target, order.held);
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
    } catch {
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

restore();
writeFileSync(pidFile, String(process.pid));
pruneSnapshots();
await probe();
await checkReach();
setInterval(() => void probe(), 600_000).unref();
setInterval(pruneSnapshots, 3_600_000).unref();
setInterval(() => void recheck(), seconds(60)).unref();
void sweepOverlays();
void baseline();
console.warn(
  `scheduler worker ${name} on ${host} (${values.dims}, ${slots} slots, ${capacity} MB, ${values.supervisor})`,
);
await Promise.all([polls(), uploads()]);
