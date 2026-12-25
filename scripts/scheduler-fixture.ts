import type { ChildProcess, StdioNull, StdioPipe } from "node:child_process";
import type * as fs from "node:fs";
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, expect, onTestFailed, onTestFinished, vi } from "vitest";

export type Run = {
  child: ChildProcess;
  output: () => string;
  done: Promise<number>;
};

export const SCALE = 0.05;
export const TTL = 120_000 * SCALE;
export const CLIENT_TTL = 30_000 * SCALE;
export const STOP_GRACE = 20_000 * SCALE;
export const CREDENTIAL = "gate-credential";
export const JOB_KEY = path.join(os.homedir(), ".ssh", "nativium-jobs");
export const hasJobKey = process.platform === "darwin" && existsSync(JOB_KEY);
export const here = path.join(import.meta.dirname, "scheduler");
export const made: Array<string> = [];
export const children: Array<ChildProcess> = [];
export const ROOTS = process.platform === "linux" ? "/tmp" : os.tmpdir();
const live = new Set<string>();

afterAll(() => {
  killGroups();
  for (const child of children) child.kill("SIGKILL");
  for (const folder of made)
    if (!live.has(folder)) rmSync(folder, { recursive: true, force: true });
});

process.on("exit", () => {
  for (const folder of live) rmSync(folder, { recursive: true, force: true });
});

function hasEnded(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as { code?: string }).code === "ESRCH";
  }
}

function removeLeftRoots(): void {
  for (const name of readdirSync(ROOTS)) {
    const [, owner] = /^nativium-scheduler-(\d+)-\w{6}$/.exec(name) ?? [];
    if (owner != null && hasEnded(Number(owner)))
      rmSync(path.join(ROOTS, name), { recursive: true, force: true });
  }
}

const groups = new Set<number>();
export const {
  NATIVIUM_SCHEDULER_TEST_NESTED: nested,
  NATIVIUM_SCHEDULER_TEST_RUN,
} = process.env;
export const isUnguarded = (process.env.NATIVIUM_SCHEDULER_PLANT ?? "")
  .split(",")
  .includes("unguarded");
export const STOPPED_SUITE = "holds a running job until the suite is stopped";
const GUARD = `exec 3<&0
trap : TERM INT HUP
"$@" < /dev/null &
child=$!
{ while read -r _ <&3; do :; done; kill -KILL 0; } &
watcher=$!
while :; do
  wait "$child"
  status=$?
  kill -0 "$child" 2> /dev/null || break
done
kill "$watcher" 2> /dev/null
exit "$status"
`;

function killGroups(): void {
  for (const group of groups) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {}
  }
}

if (!isUnguarded) {
  process.on("exit", killGroups);
  for (const [name, number] of [
    ["SIGTERM", 15],
    ["SIGINT", 2],
    ["SIGHUP", 1],
  ] as const)
    process.once(name, () => {
      killGroups();
      process.exit(128 + number);
    });
}

export function guarded(
  args: Array<string>,
  options: {
    env: NodeJS.ProcessEnv;
    cwd?: string;
    stdio: [
      StdioNull,
      StdioNull | StdioPipe | number,
      StdioNull | StdioPipe | number,
    ];
  },
): ChildProcess {
  const [, stdout, stderr] = options.stdio;
  if (isUnguarded) {
    const child = spawn(process.execPath, args, options);
    children.push(child);
    return child;
  }
  const child = spawn(
    "/bin/sh",
    ["-c", GUARD, "guard", process.execPath, ...args],
    { ...options, stdio: ["pipe", stdout, stderr], detached: true },
  );
  const { pid } = child;
  if (pid == null) return child;
  groups.add(pid);
  child.on("exit", () => groups.delete(pid));
  child.kill = (signal: NodeJS.Signals | number = "SIGTERM"): boolean => {
    if (!groups.has(pid)) return false;
    try {
      process.kill(-pid, signal);
      return true;
    } catch {
      return false;
    }
  };
  return child;
}

export function marked(run: string): Array<{ pid: number; command: string }> {
  const found: Array<{ pid: number; command: string }> = [];
  const isMarked = (text: string): boolean =>
    text === `NATIVIUM_SCHEDULER_TEST_RUN=${run}` ||
    text.startsWith(`NATIVIUM_SCHEDULER_TEST_RUN=${run}.`);
  if (process.platform === "linux") {
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const environment = readFileSync(`/proc/${name}/environ`, "utf8");
        if (environment.split("\0").some((entry) => isMarked(entry)))
          found.push({
            pid: Number(name),
            command: readFileSync(`/proc/${name}/cmdline`, "utf8")
              .replaceAll("\0", " ")
              .trim(),
          });
      } catch {}
    }
    return found;
  }
  const listed = execFileSync("ps", ["-A", "-wwE", "-o", "pid=,command="], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  for (const line of listed.split("\n")) {
    const match = /^\s*(\d+)\s(.*)$/.exec(line);
    if (match?.[2]?.split(" ").some((word) => isMarked(word)) === true)
      found.push({ pid: Number(match[1]), command: match[2].slice(0, 120) });
  }
  return found;
}

export function described(found: Array<{ pid: number }>): Array<string> {
  if (found.length === 0) return [];
  const rows = execFileSync(
    "ps",
    ["-A", "-o", "pid=,pgid=,ppid=,stat=,lstart=,command="],
    {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split("\n")
    .map((line) => ({ line, ids: line.trim().split(/\s+/, 2).map(Number) }));
  const wanted = new Set(found.map(({ pid }) => pid));
  const groups = new Set(
    rows.filter(({ ids }) => wanted.has(ids[0] ?? 0)).map(({ ids }) => ids[1]),
  );
  const shown = rows
    .filter(({ ids }) => groups.has(ids[1]))
    .map(({ line, ids }) => {
      const [pid = 0] = ids;
      return `${wanted.delete(pid) ? "left " : "with "} ${line.trim().slice(0, 300)}`;
    });
  return [
    ...shown,
    ...[...wanted].map((pid) => `left  ${pid} is no longer listed by ps`),
  ];
}

export function marker(root: string): string {
  return NATIVIUM_SCHEDULER_TEST_RUN == null
    ? path.basename(root)
    : `${NATIVIUM_SCHEDULER_TEST_RUN}.${path.basename(root)}`;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function follow(url: string, token: string, id: string): Promise<void> {
  for (;;) {
    try {
      const response = await fetch(`${url}/jobs/${id}/log?offset=0`, {
        headers: { authorization: `Bearer ${token}` },
      });
      await response.text();
      if (response.headers.has("x-exit") || !response.ok) return;
    } catch {
      return;
    }
  }
}

function watch(
  file: string,
  {
    existsSync,
    readFileSync,
    writeFileSync,
  }: Pick<typeof fs, "existsSync" | "readFileSync" | "writeFileSync">,
): void {
  const started = new Set<string>();
  writeFileSync(`${file}.ready`, "");
  setInterval(() => {
    if (!existsSync(file)) return;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const [url = "", token = "", id = ""] = line.split(" ", 3);
      if (id === "" || started.has(line)) continue;
      started.add(line);
      void follow(url, token, id);
    }
  }, 25);
}

const FOLLOWER = `import * as fs from "node:fs";\n${follow.toString()}\n(${watch.toString()})(process.argv[1], fs);`;

export function followed(
  scheduler: { env: Record<string, string | undefined>; root: string },
  id: number,
): void {
  const url = scheduler.env.NATIVIUM_SCHEDULER_URL ?? "";
  const token = scheduler.env.NATIVIUM_SCHEDULER_TOKEN ?? "";
  void follow(url, token, String(id));
  if (
    !(scheduler.env.NATIVIUM_SCHEDULER_PLANT ?? "")
      .split(",")
      .includes("follower-in-test-process")
  )
    appendFileSync(
      path.join(scheduler.root, "follow"),
      `${url} ${token} ${id}\n`,
    );
}

class RanOut extends Error {}

export async function didHappen(
  isDone: () => boolean,
  ms = Infinity,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (isDone()) return true;
    await delay(50);
  }
  return isDone();
}

export async function reached(
  isDone: () => boolean,
  ms: number,
  shown: () => string,
): Promise<void> {
  if (!(await didHappen(isDone, ms)))
    throw new RanOut(
      `the arm never reached what it measures within ${ms} ms:\n${shown()}`,
    );
}

export async function mayRunOut<T>(
  reason: string,
  wait: Promise<T>,
): Promise<T | null> {
  try {
    return await wait;
  } catch (error) {
    if (!(error instanceof RanOut)) throw error;
    onTestFailed(() => {
      console.warn(`a wait ran out, allowed since ${reason}: ${error.message}`);
    });
    return null;
  }
}

function flagsOf(
  flags: Record<string, string | number | undefined>,
): Array<string> {
  return Object.entries(flags)
    .filter(([, value]) => value != null)
    .map(([flag, value]) => `--${flag}=${value}`);
}

const started = new Map<number, string | null>();

function startOf(pid: number): string | null {
  const { stdout } = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
  });
  return stdout.trim() || null;
}

function listed(file: string): Array<number> {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number);
}

export function pids(file: string): Array<number> {
  const found = listed(file);
  for (const pid of found)
    if (!started.has(pid)) started.set(pid, startOf(pid));
  return found;
}

export function killAll(file: string): void {
  for (const pid of listed(file)) {
    const start = started.get(pid);
    if (start == null || start !== startOf(pid)) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

export async function within(
  ending: Promise<number> | Run,
  ms: number,
): Promise<number> {
  return Promise.race([
    "done" in ending ? ending.done : ending,
    (async () => {
      await delay(ms);
      throw new RanOut(
        `it didn't end within ${ms} ms${"output" in ending ? `:\n${ending.output()}` : ""}`,
      );
    })(),
  ]);
}

vi.setConfig({ testTimeout: 120_000 });

type Unrun = { mode: string; log: string };
const { NATIVIUM_TEST_UNRUN: unrunMode, NATIVIUM_TEST_UNRUN_LOG: unrunLog } =
  process.env;
const everyUnrun =
  unrunMode == null || unrunLog == null
    ? undefined
    : { mode: unrunMode, log: unrunLog };
const UNRUN_ENDS: Record<string, string> = {
  count: "",
  infrastructure: 'infra "the planted job never ran its command"',
  "exit-0": "exit 0",
};
const arms = new Map<string, number>();

function unrunShell(root: string, plant: string, unrun?: Unrun): string {
  if (unrun == null) return "";
  const { log } = unrun;
  const [mode = "", only = ""] = unrun.mode.split(":", 2);
  const end = UNRUN_ENDS[mode];
  if (end == null) throw new Error(`NATIVIUM_TEST_UNRUN has no mode ${mode}`);
  const { currentTestName = "", testPath = "" } = expect.getState();
  const test = `${path.basename(testPath)}\t${currentTestName}`;
  const arm = (arms.get(test) ?? 0) + 1;
  arms.set(test, arm);
  const line = (kind: string): string => `${kind}\t${test}\t${arm}\t${plant}\n`;
  appendFileSync(log, line("arm"));
  if (only !== "" && Number(only) !== arm) return "";
  appendFileSync(log, line("planted"));
  const bin = path.join(root, "unrun");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "job"), line("job"));
  writeFileSync(path.join(bin, "end"), end);
  writeFileSync(
    path.join(bin, "sh"),
    `#!/bin/sh
[ "$1" = run.sh ] || exec /bin/sh "$@"
PATH=\${PATH%%${bin}:*}\${PATH#*${bin}:}
cat ${bin}/job >> ${log}
[ -s ${bin}/end ] || exec /bin/sh "$@"
sed '/^exec /,$d' run.sh > unrun.sh
cat ${bin}/end >> unrun.sh
exec /bin/sh unrun.sh
`,
    { mode: 0o755 },
  );
  return `${bin}:`;
}

export const CLUSTERS = 3;
const slots = { held: 0, waiting: [] as Array<() => void> };

export async function clusterSlot(): Promise<() => void> {
  if (slots.held >= CLUSTERS)
    await new Promise<void>((resolve) => {
      slots.waiting.push(resolve);
    });
  slots.held++;
  let isHeld = true;
  return () => {
    if (!isHeld) return;
    isHeld = false;
    slots.held--;
    slots.waiting.shift()?.();
  };
}

const LABEL = 80;
const LISTED = 100;

export function withoutCommands(text: string, commands: Set<string>): string {
  const longestFirst = [...commands].toSorted(
    (left, right) => right.length - left.length,
  );
  let shown = text;
  for (const command of longestFirst)
    shown = shown.replaceAll(command, (match, offset: number, whole: string) =>
      /(?:\(\w+ |\b\d+ \(|\bjob \d+ \w+ \w+ )$/.test(
        whole.slice(Math.max(0, offset - 40), offset),
      )
        ? "<command>"
        : match,
    );
  return shown;
}

export async function cluster(
  plant = "",
  options: {
    state?: string;
    scale?: number | undefined;
    isStrict?: boolean;
    scripts?: string;
    preload?: string;
    unrun?: Unrun;
  } = {},
) {
  const scripts = options.scripts ?? here;
  removeLeftRoots();
  const root = mkdtempSync(
    path.join(ROOTS, `nativium-scheduler-${process.pid}-`),
  );
  const shell = unrunShell(root, plant, options.unrun ?? everyUnrun);
  const release = await clusterSlot();
  onTestFinished(release);
  made.push(root);
  live.add(root);
  onTestFailed(() => {
    const stalls = logged("coordinator.log")
      .split("\n")
      .filter((line) => line.includes("the coordinator's loop stalled"));
    if (stalls.length > 0) console.warn(stalls.join("\n"));
  });
  writeFileSync(path.join(root, "gate"), CREDENTIAL);
  let port = await freePort();
  const env = {
    ...process.env,
    NATIVIUM_SCHEDULER_URL: `http://127.0.0.1:${port}`,
    NATIVIUM_SCHEDULER_TOKEN: "test-token",
    NATIVIUM_SCHEDULER_TEST_RUN: marker(root),
    NATIVIUM_SCHEDULER_SCALE: String(options.scale ?? SCALE),
    NATIVIUM_SCHEDULER_PLANT: plant,
  };
  const workers = new Map<string, ChildProcess>();
  const follower = guarded(
    ["--input-type=module", "-e", FOLLOWER, path.join(root, "follow")],
    { env, stdio: ["ignore", "ignore", "ignore"] },
  );
  const state = { coordinator: undefined as ChildProcess | undefined };

  function launch(
    log: string,
    args: Array<string>,
    extra: Record<string, string> = {},
  ): ChildProcess {
    const fd = openSync(path.join(root, log), "a");
    const child = guarded(args, {
      env: { ...env, ...extra },
      stdio: ["ignore", fd, fd],
    });
    closeSync(fd);
    return child;
  }

  function logged(log: string): string {
    const file = path.join(root, log);
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  }

  async function startCoordinator(): Promise<void> {
    if (!(await didCoordinatorListen(logged("coordinator.log").length)))
      throw new Error(
        `the coordinator didn't start: ${logged("coordinator.log")}`,
      );
  }

  async function didCoordinatorListen(before: number): Promise<boolean> {
    state.coordinator = launch("coordinator.log", [
      ...(options.preload == null
        ? []
        : [
            "--import",
            `data:text/javascript,${encodeURIComponent(options.preload)}`,
          ]),
      path.join(scripts, "coordinator.ts"),
      `--state=${options.state ?? path.join(root, "state")}`,
      `--port=${port}`,
      `--gate-credential=${path.join(root, "gate")}`,
      `--split-flag=${path.join(root, "muktedir")}`,
      ...(options.isStrict === true ? [] : ["--trust-classes"]),
    ]);
    const started = state.coordinator;
    await reached(
      () =>
        logged("coordinator.log").slice(before).includes("listening") ||
        started.exitCode != null ||
        started.signalCode != null,
      60_000,
      () => logged("coordinator.log"),
    );
    return logged("coordinator.log").slice(before).includes("listening");
  }

  for (let attempt = 1; ; attempt += 1) {
    const before = logged("coordinator.log").length;
    if (await didCoordinatorListen(before)) break;
    if (
      attempt === 5 ||
      !logged("coordinator.log").slice(before).includes("EADDRINUSE")
    )
      throw new Error(
        `the coordinator didn't start: ${logged("coordinator.log")}`,
      );
    port = await freePort();
    env.NATIVIUM_SCHEDULER_URL = `http://127.0.0.1:${port}`;
  }
  if (
    !(await didHappen(
      () => existsSync(path.join(root, "follow.ready")),
      60_000,
    ))
  )
    throw new Error("the fixture's follower process didn't start");
  const commands = new Set<string>();
  const hidden = (text: string): string =>
    plant.split(",").includes("shown-command")
      ? text
      : withoutCommands(text, commands);
  const client = (
    args: Array<string>,
    extra: Record<string, string> = {},
  ): Run => {
    const command = args.slice(args.indexOf("--") + 1).join(" ");
    if (command !== "" && args.includes("--"))
      for (const shown of [
        command,
        command.slice(0, LISTED),
        command.slice(0, LABEL),
      ])
        commands.add(shown);
    const child = guarded([path.join(scripts, "cli.ts"), ...args], {
      cwd: extra.CWD ?? root,
      env: { ...env, ...extra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const text = { value: "" };
    const append = (data: Buffer): void => {
      text.value += String(data);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const done = new Promise<number>((resolve) => {
      child.on("error", (error) => {
        text.value += `fixture: the client didn't start: ${error.message}\n`;
        resolve(127);
      });
      child.on("close", (code, signal) => {
        resolve(code ?? (signal == null ? 1 : 128));
      });
    });
    const output = (): string => hidden(text.value);
    return { child, output, done };
  };

  return {
    root,
    env,
    stopCoordinator(): void {
      state.coordinator?.kill("SIGTERM");
    },
    async pause(downtime: number): Promise<void> {
      state.coordinator?.kill("SIGSTOP");
      await delay(downtime);
      state.coordinator?.kill("SIGCONT");
    },
    async restart(
      downtime = 300,
      signal: NodeJS.Signals = "SIGKILL",
      between = (): void => {},
    ): Promise<void> {
      state.coordinator?.kill(signal);
      await delay(downtime);
      between();
      await startCoordinator();
    },
    async submit(
      spec: Record<string, unknown>,
    ): Promise<{ exit: number | null; log: string }> {
      const headers = {
        authorization: `Bearer ${env.NATIVIUM_SCHEDULER_TOKEN}`,
      };
      const submitted = await fetch(`${env.NATIVIUM_SCHEDULER_URL}/jobs`, {
        method: "POST",
        headers,
        body: JSON.stringify(spec),
      });
      const { id } = (await submitted.json()) as { id: number };
      followed({ env, root }, id);
      let log = "";
      for (;;) {
        const response = await fetch(
          `${env.NATIVIUM_SCHEDULER_URL}/jobs/${id}/log?offset=${Buffer.byteLength(log)}`,
          { headers },
        );
        log += await response.text();
        const exit = response.headers.get("x-exit");
        if (exit != null) return { exit: Number(exit), log };
      }
    },
    async worker(
      name: string,
      options: {
        dims?: string;
        slots?: number | "";
        memory?: number;
        supervisor?: string;
        toolchain?: string;
        hermes?: boolean;
        devices?: string;
        unit?: string;
        slice?: string;
        jobsMemory?: number;
        baseline?: number;
        cpus?: number;
        emulatorTmp?: string;
        parts?: string;
        optional?: string;
        floor?: number;
        jobSsh?: string;
        portBase?: number;
        checkDevices?: boolean;
        isRefused?: boolean;
        connectWithin?: number;
        env?: Record<string, string>;
      } = {},
    ): Promise<ChildProcess> {
      const dir = path.join(root, name);
      const log = `${name}.log`;
      const before = logged(log).length;
      const said = (): string => logged(log).slice(before);
      const { isRefused = false, connectWithin = 60_000 } = options;
      const disk = path.join(root, `${name}-disk`);
      if (!existsSync(disk)) writeFileSync(disk, "500000 1000000");
      const child = launch(
        log,
        [
          path.join(scripts, "worker.ts"),
          `--name=${name}`,
          `--host=${name}-host`,
          `--dims=${options.dims ?? "pool=test"}`,
          `--slots=${options.slots ?? 3}`,
          `--baseline=${options.baseline ?? 0}`,
          `--root=${dir}`,
          `--checkouts=${path.join(dir, "checkouts")}`,
          `--mirror=${path.join(dir, "mirror.git")}`,
          `--remote=${path.join(dir, "mirror.git")}`,
          `--profile=${path.join(dir, "none")}`,
          `--phones=${path.join(root, `${name}-phones.json`)}`,
          `--supervisor=${options.supervisor ?? "group"}`,
          `--toolchain-extra=${options.toolchain ?? ""}`,
          ...(options.hermes === true ? ["--hermes"] : []),
          ...flagsOf({
            cpus: options.cpus,
            devices: options.devices,
            "device-unit": options.unit,
            "jobs-slice": options.slice,
            "emulator-tmp": options.emulatorTmp,
            "jobs-memory": options.jobsMemory,
            "gate-parts": options.parts,
            "gate-optional": options.optional,
            "agent-floor": options.floor,
            "job-ssh": options.jobSsh,
            "port-base": options.portBase,
          }),
          "--harness",
          ...(options.checkDevices === true ? ["--check-devices"] : []),
        ],
        {
          SN_HEAVY_MEMORY: String(options.memory ?? 4000),
          NATIVIUM_SCHEDULER_TEST_DISK: disk,
          NATIVIUM_SCHEDULER_TEST_SERVICES: path.join(root, `${name}-services`),
          ...options.env,
          ...(shell !== "" && {
            PATH: `${shell}${options.env?.PATH ?? process.env.PATH ?? ""}`,
          }),
        },
      );
      workers.set(name, child);
      if (connectWithin === 0) return child;
      const coordinator = state.coordinator;
      const answer = isRefused ? "worker: refused:" : "worker: connected to";
      await mayRunOut(
        "the errors below name how the worker failed",
        didHappen(
          () =>
            said().includes(answer) ||
            child.exitCode != null ||
            coordinator?.exitCode != null ||
            coordinator?.signalCode != null,
          connectWithin,
        ),
      );
      if (!isRefused && said().includes("worker: refused:"))
        throw new Error(`worker ${name} was refused: ${said()}`);
      if (!said().includes(answer))
        throw new Error(
          `worker ${name} ${isRefused ? "wasn't refused" : "didn't connect"}: ${said()}`,
        );
      return child;
    },
    run(args: Array<string>, extra: Record<string, string> = {}): Run {
      return client(
        [
          "run",
          "--class",
          "fast",
          "--env",
          `NATIVIUM_SCHEDULER_TEST_RUN=${marker(root)}`,
          ...args,
        ],
        extra,
      );
    },
    gate(head: string, driver: string, wait = 600): Run {
      return client(
        ["gate", head, "--driver", driver, "--wait", String(wait)],
        { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
      );
    },
    withdraw(head: string): Run {
      return client(["gate", "--withdraw", head], {
        NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL,
      });
    },
    cancel(id: number): Run {
      return client(["cancel", String(id)]);
    },
    status(): string {
      return hidden(
        execFileSync(
          process.execPath,
          [path.join(scripts, "cli.ts"), "status"],
          {
            cwd: root,
            env,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          },
        ),
      );
    },
    stop(): void {
      for (const child of workers.values()) child.kill("SIGKILL");
      follower.kill("SIGKILL");
      state.coordinator?.kill("SIGKILL");
      live.delete(root);
      release();
    },
  };
}

export type Scheduler = Awaited<ReturnType<typeof cluster>>;

export const XCRUN = `#!/bin/sh
state=STATE
[ "$1" = simctl ] || exit 1
shift
case "$1" in
  list)
    printf '{"devices":{"fake":['
    sep=""
    for file in "$state"/sims/*; do
      [ -e "$file" ] || continue
      udid=$(basename "$file")
      name=$udid
      [ -e "$state/names/$udid" ] && name=$(cat "$state/names/$udid")
      printf '%s{"udid":"%s","name":"%s","state":"%s"}' "$sep" "$udid" "$name" "$(cat "$file")"
      sep=","
    done
    printf ']}}
' ;;
  clone)
    udid="C$$-$(ls "$state/sims" | wc -l | tr -d ' ')"
    mkdir -p "$state/names"
    echo Shutdown > "$state/sims/$udid"
    echo "$3" > "$state/names/$udid"
    echo "$udid" ;;
  boot) [ -e "$state/sims/$2" ] && echo Booted > "$state/sims/$2" ;;
  shutdown) [ ! -e "$state/stuck" ] && [ -e "$state/sims/$2" ] && echo Shutdown > "$state/sims/$2" ;;
  delete) [ ! -e "$state/stuck" ] && rm -f "$state/sims/$2" ;;
  get_app_container) [ -e "$state/sims/$2" ] && [ -e "$state/apps/$2/$3" ] ;;
  uninstall) [ ! -e "$state/stuck" ] && rm -f "$state/apps/$2/$3" ;;
  *) exit 1 ;;
esac
`;

export const ADB = `#!/bin/sh
state=STATE
if [ "$1" = devices ]; then
  echo "List of devices attached"
  for dir in "$state"/adb/*; do [ -e "$dir" ] && printf '%s	device
' "$(basename "$dir")"; done
  exit 0
fi
[ "$1" = -s ] && [ -d "$state/adb/$2" ] || exit 1
serial=$2
shift 2
echo "$serial $*" >> "$state/adb.log"
case "$1 $2 $3" in
  "shell pm list") for file in "$state/adb/$serial"/*; do [ -e "$file" ] && echo "package:$(basename "$file")"; done; exit 0 ;;
  "uninstall "*) [ ! -e "$state/stuck" ] && rm -f "$state/adb/$serial/$2" ;;
  "shell cmd display") exit 0 ;;
  *) exit 1 ;;
esac
`;

const SYSTEMCTL = `#!/bin/sh
state=STATE
case "$1 $3" in
  "--user emu@"*) ;;
  *) for dir in /usr/bin /bin; do [ -x "$dir/systemctl" ] && exec "$dir/systemctl" "$@"; done; exit 1 ;;
esac
mkdir -p "$state/units"
case "$2" in
  start) touch "$state/units/$3" ;;
  stop) [ -e "$state/stuck-unit" ] || rm -f "$state/units/$3" ;;
  is-active)
    echo >> "$state/checks"
    [ -e "$state/mute-$(($(wc -l < "$state/checks")))" ] && exit 1
    if [ -e "$state/units/$3" ]; then echo active; else echo inactive; exit 3; fi ;;
  *) exit 1 ;;
esac
`;

export function fakeDevices(root: string): {
  state: string;
  env: { ANDROID_HOME: string; PATH: string };
} {
  const state = path.join(root, "devices");
  const bin = path.join(root, "bin");
  const sdk = path.join(root, "sdk");
  const tools = path.join(sdk, "platform-tools");
  for (const dir of [
    bin,
    tools,
    path.join(state, "sims"),
    path.join(state, "adb"),
  ])
    mkdirSync(dir, { recursive: true });
  for (const [file, text] of [
    [path.join(bin, "xcrun"), XCRUN],
    [path.join(tools, "adb"), ADB],
    [path.join(bin, "systemctl"), SYSTEMCTL],
  ] as const)
    writeFileSync(
      file,
      text.replace("STATE", () => state),
      { mode: 0o755 },
    );
  return {
    state,
    env: { ANDROID_HOME: sdk, PATH: `${bin}:${process.env.PATH ?? ""}` },
  };
}

export function committedRepo(
  root: string,
  files?: Record<string, string>,
): string {
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  const written = files ?? { file: "committed\n" };
  for (const [file, text] of Object.entries(written))
    writeFileSync(path.join(repo, file), text);
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    ["commit", "-qm", "base"],
  ])
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo },
    );
  return repo;
}

export function batches(root: string): Array<string> {
  const file = path.join(root, "batches");
  return existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter(Boolean)
    : [];
}

export function gateDriver(
  root: string,
  {
    seconds = 2,
    hangsOnce = false,
  }: { seconds?: number; hangsOnce?: boolean } = {},
): string {
  const driver = path.join(root, "driver.sh");
  const hang = hangsOnce
    ? `if [ ! -e ${root}/hung ]; then touch ${root}/hung; sleep 60; fi\n`
    : "";
  writeFileSync(
    driver,
    `#!/bin/sh\necho "$*" >> ${root}/batches\nmkdir ${root}/busy 2>/dev/null || echo overlap >> ${root}/overlaps\ntouch ${root}/started\n${hang}sleep ${seconds}\nrmdir ${root}/busy\nfor head in "$@"; do echo "gate result $head 0 landed $head"; done\n`,
    { mode: 0o755 },
  );
  return driver;
}

export async function staged(
  plant: string,
  files: Record<string, string>,
  command: Array<string>,
  options: {
    tree?: string;
    hermes?: boolean;
    spec?: Record<string, unknown>;
    after?: (scheduler: Scheduler) => Promise<void>;
  } = {},
): Promise<{ exit: number | null; log: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { hermes: options.hermes === true });
  const repo = path.join(scheduler.root, "repo");
  const git = (args: Array<string>): string =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, encoding: "utf8" },
    ).trim();
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-qm", "one"]);
  const commit = git(["rev-parse", "HEAD"]);
  git([
    "push",
    "-q",
    path.join(scheduler.root, "w1", "mirror.git"),
    `${commit}:refs/snapshots/${commit}`,
  ]);
  const result = await scheduler.submit({
    class: "fast",
    command,
    checkout: "repo",
    commit,
    tree: options.tree ?? git(["show", "-s", "--format=%T", commit]),
    staged: ["w1-host"],
    ...options.spec,
  });
  await options.after?.(scheduler);
  scheduler.stop();
  return result;
}
