import type { ChildProcess, StdioNull, StdioPipe } from "node:child_process";
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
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
import { afterAll } from "vitest";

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
export const here = path.join(import.meta.dirname, "scheduler");
export const made: Array<string> = [];
export const children: Array<ChildProcess> = [];
export const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

afterAll(() => {
  killGroups();
  for (const child of children) child.kill("SIGKILL");
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

const groups = new Set<number>();
export const {
  NATIVIUM_SCHEDULER_TEST_NESTED: nested,
  NATIVIUM_SCHEDULER_TEST_RUN,
} = process.env;
export const isUnguarded = (process.env.NATIVIUM_SCHEDULER_PLANT ?? "")
  .split(",")
  .includes("unguarded");
export const STOPPED_SUITE = "holds a running job until the suite is stopped";
const GUARD = `
const { spawn } = require("node:child_process");
const [command, ...args] = process.argv.slice(1);
const child = spawn(command, args, { stdio: ["ignore", "inherit", "inherit"] });
const signals = ["SIGTERM", "SIGINT", "SIGHUP"];
for (const name of signals) process.on(name, () => {});
process.stdin.on("close", () => process.kill(0, "SIGKILL"));
process.stdin.resume();
child.on("exit", (code, signal) => {
  process.stdin.removeAllListeners("close");
  process.stdin.destroy();
  for (const name of signals) process.removeAllListeners(name);
  if (signal == null) process.exit(code ?? 1);
  process.kill(process.pid, signal);
});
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
    process.execPath,
    ["-e", GUARD, "--", process.execPath, ...args],
    { ...options, stdio: ["pipe", stdout, stderr], detached: true },
  );
  const { pid } = child;
  if (pid == null) return child;
  groups.add(pid);
  child.on("exit", () => groups.delete(pid));
  child.kill = (signal: NodeJS.Signals | number = "SIGTERM"): boolean => {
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

export async function didHappen(
  isDone: () => boolean,
  ms: number,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (isDone()) return true;
    await delay(50);
  }
  return isDone();
}

export function pids(file: string): Array<number> {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number);
}

export function killAll(file: string): void {
  for (const pid of pids(file)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
}

export async function within(
  promise: Promise<number>,
  ms: number,
): Promise<number | null> {
  return Promise.race([
    promise,
    (async () => {
      await delay(ms);
      return null;
    })(),
  ]);
}

export async function cluster(
  plant = "",
  options: { state?: string; scale?: number | undefined } = {},
) {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-scheduler-"));
  made.push(root);
  writeFileSync(path.join(root, "gate"), CREDENTIAL);
  const port = await freePort();
  const env = {
    ...process.env,
    NATIVIUM_SCHEDULER_URL: `http://127.0.0.1:${port}`,
    NATIVIUM_SCHEDULER_TOKEN: "test-token",
    NATIVIUM_SCHEDULER_TEST_RUN: marker(root),
    NATIVIUM_SCHEDULER_SCALE: String(options.scale ?? SCALE),
    NATIVIUM_SCHEDULER_PLANT: plant,
  };
  const workers = new Map<string, ChildProcess>();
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
    const before = logged("coordinator.log").length;
    state.coordinator = launch("coordinator.log", [
      path.join(here, "coordinator.ts"),
      `--state=${options.state ?? path.join(root, "state")}`,
      `--port=${port}`,
      `--gate-credential=${path.join(root, "gate")}`,
      `--split-flag=${path.join(root, "muktedir")}`,
    ]);
    const hasStarted = await didHappen(
      () => logged("coordinator.log").slice(before).includes("listening"),
      10_000,
    );
    if (!hasStarted)
      throw new Error(
        `the coordinator didn't start: ${logged("coordinator.log")}`,
      );
  }

  await startCoordinator();
  const client = (
    args: Array<string>,
    extra: Record<string, string> = {},
  ): Run => {
    const child = guarded([path.join(here, "cli.ts"), ...args], {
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
      child.on("close", (code, signal) => {
        resolve(code ?? (signal == null ? 1 : 128));
      });
    });
    return { child, output: () => text.value, done };
  };

  return {
    root,
    env,
    stopCoordinator(): void {
      state.coordinator?.kill("SIGTERM");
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
      let log = "";
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const response = await fetch(
          `${env.NATIVIUM_SCHEDULER_URL}/jobs/${id}/log?offset=${Buffer.byteLength(log)}`,
          { headers },
        );
        log += await response.text();
        const exit = response.headers.get("x-exit");
        if (exit != null) return { exit: Number(exit), log };
      }
      return { exit: null, log };
    },
    async worker(
      name: string,
      options: {
        dims?: string;
        slots?: number;
        memory?: number;
        supervisor?: string;
        toolchain?: string;
        hermes?: boolean;
        devices?: string;
        parts?: string;
        floor?: number;
        jobSsh?: string;
        isPrivate?: boolean;
        portBase?: number;
        env?: Record<string, string>;
      } = {},
    ): Promise<ChildProcess> {
      const dir = path.join(root, name);
      const log = `${name}.log`;
      const child = launch(
        log,
        [
          path.join(here, "worker.ts"),
          `--name=${name}`,
          `--host=${name}-host`,
          `--dims=${options.dims ?? "pool=test"}`,
          `--slots=${options.slots ?? 3}`,
          `--root=${dir}`,
          `--checkouts=${path.join(dir, "checkouts")}`,
          `--mirror=${path.join(dir, "mirror.git")}`,
          `--remote=${path.join(dir, "mirror.git")}`,
          `--profile=${path.join(dir, "none")}`,
          `--supervisor=${options.supervisor ?? "group"}`,
          `--toolchain-extra=${options.toolchain ?? ""}`,
          ...(options.hermes === true ? ["--hermes"] : []),
          ...(options.devices == null ? [] : [`--devices=${options.devices}`]),
          ...(options.parts == null ? [] : [`--gate-parts=${options.parts}`]),
          ...(options.floor == null ? [] : [`--agent-floor=${options.floor}`]),
          ...(options.jobSsh == null ? [] : [`--job-ssh=${options.jobSsh}`]),
          ...(options.portBase == null
            ? []
            : [`--port-base=${options.portBase}`]),
          ...(options.isPrivate === true ? [] : ["--harness"]),
        ],
        { SN_HEAVY_MEMORY: String(options.memory ?? 4000), ...options.env },
      );
      workers.set(name, child);
      if (!(await didHappen(() => logged(log).includes("connected"), 10_000)))
        throw new Error(`worker ${name} didn't connect: ${logged(log)}`);
      return child;
    },
    run(args: Array<string>, extra: Record<string, string> = {}): Run {
      return client(
        [
          "run",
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
    status(): string {
      return execFileSync(
        process.execPath,
        [path.join(here, "cli.ts"), "status"],
        { cwd: root, env, encoding: "utf8" },
      );
    },
    stop(): void {
      for (const child of workers.values()) child.kill("SIGKILL");
      state.coordinator?.kill("SIGKILL");
    },
  };
}

export type Scheduler = Awaited<ReturnType<typeof cluster>>;
