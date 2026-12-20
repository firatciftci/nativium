import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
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
import { setTimeout as delay } from "node:timers/promises";
import type { Job } from "./ledger.ts";
import {
  call,
  GATE_CREDENTIAL,
  isPlanted,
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
    slots: 3,
    dims: "",
    parts: "fast linux=9000",
    floor: 6000,
    extra:
      "--capacity=19500 --jobs-slice=nativium-jobs.slice --jobs-memory=23800",
    devices:
      "sn-android=android:1,sn-android-2=android:1,sn-android-28=android:1,sn-android-tablet=android:1",
  },
  karger: {
    slots: 4,
    dims: "",
    parts: "fast mac=4000/fast full=8000,hosts=8000",
    floor: 8000,
    extra: "--gate-optional=hosts",
    devices:
      "sn-ios=ios:2,sn-ios-2=ios:2,sn-ios-26=ios:2,sn-ipad=ios:2,sn-iphone-duo=ios:2",
  },
};
const WORKER_LABEL = "dev.nativium.worker";
const DRIVER_LABEL = "dev.nativium.gate-driver";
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
): { dir: string; digest: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scheduler-bundle-"));
  mkdirSync(path.join(dir, "scripts", "scheduler"), { recursive: true });
  const hash = createHash("sha256");
  const git = (args: Array<string>): string =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  const listed = git(["ls-tree", "--name-only", ref, "scripts/scheduler/"])
    .split("\n")
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const shared = isPlanted("bundle-without-fast-plan")
    ? []
    : ["scripts/fast-plan.ts"];
  for (const file of [...shared, ...listed]) {
    const text = isPlanted("deploy-worktree")
      ? readFileSync(path.join(repo, file), "utf8")
      : git(["show", `${ref}:${file}`]);
    writeFileSync(path.join(dir, file), text);
    hash.update(file).update(text);
  }
  const manifest = `${JSON.stringify({ type: "module", imports: { "#scripts/*": "./scripts/*.ts" } }, null, 2)}\n`;
  writeFileSync(path.join(dir, "package.json"), manifest);
  return { dir, digest: hash.update(manifest).digest("hex").slice(0, 16) };
}

function reload(label: string, file: string): string {
  const service = `gui/$(id -u)/${label}`;
  return `launchctl bootout ${service} 2>/dev/null; for i in $(seq 100); do launchctl print ${service} > /dev/null 2>&1 || break; sleep 0.2; done; launchctl bootstrap gui/$(id -u) ${file}`;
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
    const response = await call("/drain", {
      body: { drain: isDraining, pid: process.pid },
      timeout: seconds(10),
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
  const response = await call("/status", { timeout: seconds(10) });
  return ((await response.json()) as { jobs: Array<Job> }).jobs;
}

function awaited(job: Job, now: number, waited: Set<number>): void {
  const ran = Math.round((now - (job.started ?? now)) / seconds(1));
  if (ran > job.limit + 60)
    throw new Error(
      `deploy stopped: job ${job.id} (${job.label}) on ${job.worker} is still running ${ran} s after it started, past its ${job.limit} s run limit; the coordinator admits jobs again`,
    );
  if (!waited.has(job.id))
    console.warn(
      `the deploy waits for job ${job.id} (${job.label}) on ${job.worker}, running ${ran} s of its ${job.limit} s run limit`,
    );
  waited.add(job.id);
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
  for (;;) {
    const running = jobs.filter(
      ({ state, id, class: kind }) =>
        state !== "queued" &&
        (id !== own || kind !== "gate" || isPlanted("no-self-exempt")),
    );
    if (running.length === 0) return;
    const now = Date.now();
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
  apply: () => void;
};

function coordinatorTarget({ dir, digest }: Built): Target {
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

function driverTarget(digest: string): Target {
  const logs = path.join(home, "Library", "Logs", "nativium-gate-driver");
  mkdirSync(logs, { recursive: true });
  const file = path.join(
    home,
    "Library",
    "LaunchAgents",
    `${DRIVER_LABEL}.plist`,
  );
  const PATH = [
    path.dirname(process.execPath),
    path.join(home, ".vite-plus", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(":");
  const host = os.hostname().split(".", 1)[0]?.toLowerCase() ?? "serok";
  const text = plist(
    DRIVER_LABEL,
    [
      process.execPath,
      path.join(installed, "scripts", "scheduler", "worker.ts"),
      `--name=${host}-gate`,
      `--host=${host}`,
      `--dims=os=darwin,host=${host},role=gate`,
      "--slots=1",
      `--root=${path.join(home, ".cache", "nativium", "gate-driver")}`,
      "--deployed",
    ],
    logs,
    `\n  <key>WorkingDirectory</key><string>${installed}</string>\n  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${PATH}</string></dict>`,
  );
  const stamp = path.join(home, ".cache", "nativium", "gate-driver.installed");
  const wanted = `${digest} ${createHash("sha256").update(text).digest("hex")}`;
  return {
    name: `${host}-gate`,
    wanted,
    read: () =>
      existsSync(stamp) && isLoaded(DRIVER_LABEL)
        ? readFileSync(stamp, "utf8")
        : "",
    stage: () => {},
    apply: () => {
      writeFileSync(file, text);
      run("/bin/sh", ["-c", reload(DRIVER_LABEL, file)]);
      writeFileSync(stamp, wanted);
    },
  };
}

function ssh(host: string, command: string, input?: string): string {
  return run("ssh", [...SSH, host, command], input);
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
    slots,
    dims: extraDims,
    devices,
    parts,
    floor,
    extra,
  }: {
    slots: number;
    dims: string;
    devices: string;
    parts: string;
    floor: number;
    extra: string;
  },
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
  const program = `node $HOME/${remoteInstalled}/scripts/scheduler/worker.ts --name=${host} --host=${host} --dims=${dims} --slots=${slots} --devices=${devices} --gate-parts=${JSON.stringify(parts)} --agent-floor=${floor}${extra === "" ? "" : ` ${extra}`} --deployed${os_ === "darwin" ? ` --hermes --job-ssh=$HOME/${JOB_KEY}` : ` --device-unit=${EMULATOR_UNIT}`}`;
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
    apply: () => {
      ssh(host, `rm -rf ${remoteInstalled} && mv ${next} ${remoteInstalled}`);
      ssh(
        host,
        "mkdir -p .config/nativium && umask 077 && cat > .config/nativium/scheduler.json",
        JSON.stringify(settings),
      );
      if (os_ === "linux") {
        ssh(
          host,
          "mkdir -p .config/systemd/user && cat > .config/systemd/user/nativium-worker.service",
          service,
        );
        ssh(
          host,
          "systemctl --user daemon-reload && systemctl --user enable -q nativium-worker && systemctl --user restart nativium-worker",
        );
      } else {
        const file = `Library/LaunchAgents/${WORKER_LABEL}.plist`;
        ssh(
          host,
          `mkdir -p Library/Logs/nativium-worker && cat > ${file}`,
          service,
        );
        ssh(host, reload(WORKER_LABEL, file));
      }
      ssh(host, `echo ${stamp} > ${remoteInstalled}/INSTALLED`);
    },
  };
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
  await drain();
  try {
    for (const [index, target] of stale.entries()) {
      target.apply();
      if (index === 0 && isPlanted("admit-early")) await admit(false);
    }
    const wrong = targets.filter((target) => target.read() !== target.wanted);
    if (wrong.length > 0)
      throw new Error(
        `deploy of ${digest} didn't verify: ${wrong.map((target) => `${target.name} reads ${target.read() || "nothing"}, not ${target.wanted}`).join("; ")}`,
      );
  } finally {
    await admit(false);
  }
  console.warn(
    `scheduler deployed ${digest}, verified on ${targets.map((target) => `${target.name} (${target.wanted})`).join(", ")}`,
  );
}

async function deploy(): Promise<void> {
  const repo = path.join(here, "..", "..");
  execFileSync("git", ["-C", repo, "fetch", "-q", "origin", "main"], {
    stdio: "inherit",
  });
  const built = bundle(repo, "origin/main");
  try {
    await converge(
      [
        coordinatorTarget(built),
        driverTarget(built.digest),
        ...Object.entries(WORKERS).map(([host, options]) =>
          workerTarget(built, host, options),
        ),
      ],
      built.digest,
    );
    serve();
  } finally {
    rmSync(built.dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (strictArgs({}, "node scripts/scheduler/install.ts") == null)
    process.exitCode = usageExit();
  else await deploy();
}
