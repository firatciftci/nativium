import type { ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, describe, it } from "vitest";

type Run = { child: ChildProcess; output: () => string; done: Promise<number> };

const SCALE = 0.05;
const TTL = 120_000 * SCALE;
const CLIENT_TTL = 30_000 * SCALE;
const STOP_GRACE = 20_000 * SCALE;
const CREDENTIAL = "gate-credential";
const here = path.join(import.meta.dirname, "scheduler");
const made: Array<string> = [];
const children: Array<ChildProcess> = [];
const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

afterAll(() => {
  for (const child of children) child.kill("SIGKILL");
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function didHappen(isDone: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (isDone()) return true;
    await delay(50);
  }
  return isDone();
}

function pids(file: string): Array<number> {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number);
}

function killAll(file: string): void {
  for (const pid of pids(file)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
}

async function within(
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

async function cluster(plant = "") {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-scheduler-"));
  made.push(root);
  writeFileSync(path.join(root, "gate"), CREDENTIAL);
  const port = await freePort();
  const env = {
    ...process.env,
    NATIVIUM_SCHEDULER_URL: `http://127.0.0.1:${port}`,
    NATIVIUM_SCHEDULER_TOKEN: "test-token",
    NATIVIUM_SCHEDULER_SCALE: String(SCALE),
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
    const child = spawn(process.execPath, args, {
      env: { ...env, ...extra },
      stdio: ["ignore", fd, fd],
    });
    closeSync(fd);
    children.push(child);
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
      `--state=${path.join(root, "state")}`,
      `--port=${port}`,
      `--gate-credential=${path.join(root, "gate")}`,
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
  return {
    root,
    async restart(downtime = 300): Promise<void> {
      state.coordinator?.kill("SIGKILL");
      await delay(downtime);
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
        ],
        { SN_HEAVY_MEMORY: String(options.memory ?? 4000) },
      );
      workers.set(name, child);
      if (!(await didHappen(() => logged(log).includes("connected"), 10_000)))
        throw new Error(`worker ${name} didn't connect: ${logged(log)}`);
      return child;
    },
    run(args: Array<string>, extra: Record<string, string> = {}): Run {
      const child = spawn(
        process.execPath,
        [path.join(here, "cli.ts"), "run", ...args],
        {
          cwd: extra.CWD ?? root,
          env: { ...env, ...extra },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      children.push(child);
      const text = { value: "" };
      const append = (data: Buffer): void => {
        text.value += String(data);
      };
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      const done = new Promise<number>((resolve) => {
        child.on("close", (code, signal) => {
          resolve(code ?? (signal == null ? 1 : 128));
        });
      });
      return { child, output: () => text.value, done };
    },
    stop(): void {
      for (const child of workers.values()) child.kill("SIGKILL");
      state.coordinator?.kill("SIGKILL");
    },
  };
}

async function doesTreeOutliveKilledClient(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  await didHappen(() => pids(file).length === 2, 10_000);
  run.child.kill("SIGKILL");
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    CLIENT_TTL + 3000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function doesTreeOutliveStoppedClient(
  plant: string,
  supervisor: string,
): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor });
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  await didHappen(() => pids(file).length === 2, 10_000);
  run.child.kill("SIGTERM");
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    4000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function budgetFreedEarly(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000 });
  const file = path.join(scheduler.root, "pids");
  const holder = scheduler.run([
    "--mem",
    "800",
    "--",
    "sh",
    "-c",
    `sh -c 'trap "" TERM; echo $$ >> ${file}; while :; do sleep 0.1; done' & echo $$ >> ${file}; wait`,
  ]);
  await didHappen(() => pids(file).length === 2, 10_000);
  holder.child.kill("SIGKILL");
  const waiter = scheduler.run([
    "--mem",
    "500",
    "--",
    "sh",
    "-c",
    `for pid in $(cat ${file}); do kill -0 $pid 2>/dev/null && echo "alive $pid"; done; echo checked`,
  ]);
  await within(waiter.done, CLIENT_TTL + STOP_GRACE + 6000);
  scheduler.stop();
  killAll(file);
  return waiter.output();
}

async function doesTreeOutliveKilledWorker(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  scheduler.run(["--", "sh", "-c", `sleep 60 & echo $! $$ > ${file}; wait`]);
  await didHappen(() => pids(file).length === 2, 10_000);
  worker.kill("SIGKILL");
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    3000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function restartedWorker(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "for i in 1 2 3 4 5 6 7 8 9 10; do echo line $i; sleep 0.2; done",
  ]);
  await didHappen(() => run.output().includes("line 1\n"), 10_000);
  worker.kill("SIGKILL");
  await delay(500);
  await scheduler.worker("w1");
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

function deployed(plant: string): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "scheduler-deploy-"));
  const git = (args: Array<string>): void => {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, stdio: "ignore" },
    );
  };
  git(["init", "-q"]);
  mkdirSync(path.join(repo, "scripts", "scheduler"), { recursive: true });
  writeFileSync(path.join(repo, "scripts", "budget.ts"), "export {};\n");
  writeFileSync(
    path.join(repo, "scripts", "scheduler", "worker.ts"),
    "landed\n",
  );
  git(["add", "-A"]);
  git(["commit", "-qm", "landed"]);
  writeFileSync(
    path.join(repo, "scripts", "scheduler", "worker.ts"),
    "unlanded\n",
  );
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir } = bundle(${JSON.stringify(repo)}, "HEAD"); process.stdout.write(dir);`;
  const dir = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  const text = readFileSync(
    path.join(dir, "scripts", "scheduler", "worker.ts"),
    "utf8",
  );
  rmSync(dir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
  return text;
}

async function droppedFollow(
  plant: string,
): Promise<{ exit: number; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "i=1; while [ $i -le 30 ]; do echo line $i; i=$((i + 1)); sleep 0.1; done",
  ]);
  await didHappen(() => run.output().includes("line 5"), 10_000);
  await scheduler.restart();
  const exit = (await within(run.done, 20_000)) ?? -1;
  scheduler.stop();
  return { exit, output: run.output() };
}

async function expiredOnce(
  plant: string,
): Promise<{ exit: number | null; output: string; left: Array<number> }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--dim",
    "pool=test",
    "--",
    "sh",
    "-c",
    `echo $$ >> ${file}; echo started; sleep 1; echo finished`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  first.kill("SIGSTOP");
  await scheduler.worker("w2");
  const exit = await within(run.done, TTL + 5000);
  first.kill("SIGCONT");
  await didHappen(() => pids(file).every((pid) => !isAlive(pid)), 4000);
  const left = pids(file).filter((pid) => isAlive(pid));
  run.child.kill("SIGKILL");
  scheduler.stop();
  killAll(file);
  return { exit, output: run.output(), left };
}

async function order(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { slots: 1 });
  const file = path.join(scheduler.root, "order");
  const blocker = scheduler.run(["--", "sh", "-c", "echo started; sleep 1"]);
  await didHappen(() => blocker.output().includes("started\n"), 10_000);
  const background = scheduler.run([
    "--class",
    "background",
    "--",
    "sh",
    "-c",
    `echo background >> ${file}`,
  ]);
  await delay(200);
  const gate = scheduler.run(
    ["--class", "gate", "--", "sh", "-c", `echo gate >> ${file}`],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await Promise.all([blocker.done, background.done, gate.done]);
  scheduler.stop();
  return readFileSync(file, "utf8");
}

async function claimedGate(
  plant: string,
): Promise<{ output: string; environment: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--class",
    "gate",
    "--env",
    "NATIVIUM_FAST_GATE=1",
    "--",
    "sh",
    "-c",
    "echo gate=$(printenv NATIVIUM_FAST_GATE || echo none)",
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return {
    output: run.output(),
    environment: /gate=\w+/.exec(run.output())?.[0] ?? "",
  };
}

async function boundedWait(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000 });
  const holder = scheduler.run([
    "--mem",
    "800",
    "--label",
    "holder",
    "--",
    "sh",
    "-c",
    "echo started; sleep 30",
  ]);
  await didHappen(() => holder.output().includes("started\n"), 10_000);
  const waiter = scheduler.run(["--mem", "500", "--wait", "60", "--", "true"]);
  const exit = await within(waiter.done, 6000);
  waiter.child.kill("SIGKILL");
  holder.child.kill("SIGTERM");
  await holder.done;
  scheduler.stop();
  return { exit, output: waiter.output() };
}

async function survivesCoordinatorDowntime(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; sleep ${TTL / 1000 + 3}; echo finished`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  await scheduler.restart(TTL + 1000);
  const exit = await within(run.done, TTL);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function limited(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--limit", "20", "--", "sleep", "30"]);
  const exit = await within(run.done, 5000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function mismatchedToolchain(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { toolchain: "fake=a" });
  const run = scheduler.run(["--toolchain", "fake=b", "--", "echo", "ran"]);
  const exit = await within(run.done, 6000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function wrongTree(
  plant: string,
): Promise<{ exit: number | null; log: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = path.join(scheduler.root, "repo");
  mkdirSync(repo);
  const git = (args: Array<string>): string =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, encoding: "utf8" },
    ).trim();
  git(["init", "-q"]);
  writeFileSync(path.join(repo, "file"), "one\n");
  git(["add", "file"]);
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
    command: ["cat", "file"],
    checkout: "repo",
    commit,
    tree: "0".repeat(40),
    staged: ["w1-host"],
  });
  scheduler.stop();
  return result;
}

async function isCleanedUp(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const marker = path.join(scheduler.root, "marker");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `touch ${marker}; echo "rm -f ${marker}" >> "$NATIVIUM_JOB_CLEANUP"; echo started; sleep 60`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  run.child.kill("SIGTERM");
  const isGone = await didHappen(() => !existsSync(marker), 4000);
  scheduler.stop();
  return isGone;
}

async function besideGate(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 10_000 });
  const file = path.join(scheduler.root, "order");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "5000",
      "--",
      "sh",
      "-c",
      "echo started; sleep 6",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await didHappen(() => gate.output().includes("started\n"), 10_000);
  const job = [
    "--mem",
    "2000",
    "--",
    "sh",
    "-c",
    `echo started >> ${file}; sleep 2`,
  ];
  const first = scheduler.run(job);
  const second = scheduler.run(job);
  await didHappen(() => existsSync(file), 2500);
  await delay(500);
  const early = existsSync(file) ? readFileSync(file, "utf8") : "";
  await Promise.all([gate.done, first.done, second.done]);
  scheduler.stop();
  return early;
}

describe.concurrent("the scheduler", () => {
  it("runs a job on a snapshot of the client's worktree, uncommitted changes included, and passes its output and exit code through", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const repo = path.join(scheduler.root, "repo");
    mkdirSync(repo);
    const git = (args: Array<string>): Buffer =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        { cwd: repo },
      );
    git(["init", "-q"]);
    writeFileSync(path.join(repo, "file"), "committed\n");
    git(["add", "file"]);
    git(["commit", "-qm", "base"]);
    writeFileSync(path.join(repo, "file"), "uncommitted\n");
    const run = scheduler.run(
      [
        "--dim",
        "pool=test",
        "--checkout",
        "repo",
        "--",
        "sh",
        "-c",
        "cat file; exit 3",
      ],
      { CWD: repo },
    );
    expect(await run.done, run.output()).toBe(3);
    expect(run.output()).toContain("uncommitted");
    scheduler.stop();
  });

  it("stops a job and its process tree once its killed client's lease lapses, and the control that never lapses client leases leaves them running", async ({
    expect,
  }) => {
    expect(await doesTreeOutliveKilledClient("")).toBe(false);
    expect(await doesTreeOutliveKilledClient("client-lease")).toBe(true);
  });

  it("stops a job's whole process tree when its client stops, and the control that signals only the job's first process leaves its child", async ({
    expect,
  }) => {
    expect(await doesTreeOutliveStoppedClient("", "group")).toBe(false);
    expect(await doesTreeOutliveStoppedClient("process-tree", "group")).toBe(
      true,
    );
  });

  it.runIf(hasSystemd)(
    "stops a job's whole systemd unit when its client stops, and the control that kills only the unit's main process leaves its child",
    async ({ expect }) => {
      expect(await doesTreeOutliveStoppedClient("", "systemd")).toBe(false);
      expect(
        await doesTreeOutliveStoppedClient("process-tree", "systemd"),
      ).toBe(true);
    },
  );

  it("holds a killed client's budget until every process of its job is gone, and the control that frees it when the first process ends lets a job start beside a live one", async ({
    expect,
  }) => {
    const kept = await budgetFreedEarly("");
    expect(kept).toContain("checked");
    expect(kept).not.toMatch(/^alive \d+$/m);
    const planted = await budgetFreedEarly("early-release");
    expect(planted).toMatch(/^alive \d+$/m);
  });

  it("stops a job's process tree when its worker is killed, and the control whose jobs don't watch their worker leaves them running", async ({
    expect,
  }) => {
    expect(await doesTreeOutliveKilledWorker("")).toBe(false);
    expect(await doesTreeOutliveKilledWorker("unbound")).toBe(true);
  });

  it("follows a job's log across a coordinator restart without losing or repeating a line, and the control that reconnects at offset zero repeats lines", async ({
    expect,
  }) => {
    const kept = await droppedFollow("");
    expect(kept.exit, kept.output).toBe(0);
    const lines = kept.output
      .split("\n")
      .filter((line) => line.startsWith("line "));
    expect(lines).toEqual(
      Array.from({ length: 30 }, (_, index) => `line ${index + 1}`),
    );
    const planted = await droppedFollow("follow-offset");
    expect(
      planted.output.split("\n").filter((line) => line === "line 1").length,
    ).toBeGreaterThan(1);
  });

  it("retries a job once on another worker when its worker's lease expires, and the control that never expires worker leases leaves the client waiting", async ({
    expect,
  }) => {
    const kept = await expiredOnce("");
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w1-host, attempt 1: the worker's lease expired \(no heartbeat for 120 s\); retrying once/,
    );
    expect(kept.output).toContain("started on w2-host (attempt 2");
    expect(kept.left).toEqual([]);
    const planted = await expiredOnce("worker-lease");
    expect(planted.exit, planted.output).toBeNull();
  });

  it("ends a job as an infrastructure failure naming the host and the job when its worker's lease expires on both attempts", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    const first = await scheduler.worker("w1");
    const file = path.join(scheduler.root, "pids");
    const run = scheduler.run([
      "--dim",
      "pool=test",
      "--",
      "sh",
      "-c",
      `echo $$ >> ${file}; echo started; sleep 60`,
    ]);
    await didHappen(() => run.output().includes("started\n"), 10_000);
    first.kill("SIGSTOP");
    const second = await scheduler.worker("w2");
    await didHappen(
      () => run.output().includes("started on w2-host"),
      TTL + 10_000,
    );
    await didHappen(() => pids(file).length === 2, 5000);
    second.kill("SIGSTOP");
    const exit = await within(run.done, TTL + 10_000);
    expect(exit, run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w2-host: the worker's lease expired \(no heartbeat for 120 s\), on both attempts; check that w2-host is up and its worker runs/,
    );
    first.kill("SIGCONT");
    second.kill("SIGCONT");
    expect(
      await didHappen(() => pids(file).every((pid) => !isAlive(pid)), 4000),
      "the fenced workers stop their expired jobs",
    ).toBe(true);
    scheduler.stop();
    killAll(file);
  });

  it("starts a waiting gate before a background job that was queued first, and the control that ignores classes starts them in arrival order", async ({
    expect,
  }) => {
    expect(await order("")).toBe("gate\nbackground\n");
    expect(await order("priority")).toBe("background\ngate\n");
  });

  it("runs a job that claims the gate class without the gate's credential in the fast class, with a line saying so, and the control that trusts the claim runs it as a gate", async ({
    expect,
  }) => {
    const kept = await claimedGate("");
    expect(kept.output).toMatch(
      /job \d+ asked for the gate class without the gate's credential, so it runs in the fast class/,
    );
    expect(kept.environment).toBe("gate=none");
    const planted = await claimedGate("gate-identity");
    expect(planted.output).not.toContain("without the gate's credential");
    expect(planted.environment).toBe("gate=1");
  });

  it("ends a wait past its bound as an infrastructure failure that names what holds the host, and the control without the bound waits on", async ({
    expect,
  }) => {
    const kept = await boundedWait("");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /waited 60 s without starting: w1-host: 500 MB doesn't fit beside 800 of 1000 MB held by job \d+ \(fast holder, running/,
    );
    expect(kept.output).toMatch(
      /scheduler: waiting \d+ s: w1-host: 500 MB doesn't fit/,
    );
    const planted = await boundedWait("wait-bound");
    expect(planted.exit, planted.output).toBeNull();
  });

  it("keeps a running job through a coordinator outage longer than a lease, and the control without the grace after a restart expires it", async ({
    expect,
  }) => {
    const kept = await survivesCoordinatorDowntime("");
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("finished");
    expect(kept.output).not.toContain("lease expired");
    const planted = await survivesCoordinatorDowntime("no-grace");
    expect(planted.exit, planted.output).not.toBe(0);
    expect(planted.output).toMatch(/heartbeat lapsed|lease expired/);
  });

  it("refuses a job with an infrastructure failure naming the ledger when it can't write it", async ({
    expect,
  }) => {
    const scheduler = await cluster("ledger-full");
    await scheduler.worker("w1");
    const run = scheduler.run(["--", "echo", "x".repeat(60_000)]);
    expect(await within(run.done, 6000), run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: the scheduler can't write its ledger in .*; free space on that disk/,
    );
    scheduler.stop();
  });

  it("stops a job past its class's run limit and reports it as timed out, and the control without the limit lets it run on", async ({
    expect,
  }) => {
    const kept = await limited("");
    expect(kept.exit, kept.output).toBe(124);
    expect(kept.output).toContain("timed out after 20 s");
    const planted = await limited("run-limit");
    expect(planted.exit, planted.output).toBeNull();
  });

  it("refuses a job whose declared toolchain no worker has, naming both, and the control that ignores toolchains runs it", async ({
    expect,
  }) => {
    const kept = await mismatchedToolchain("");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain(
      "w1-host has fake a, and the job needs fake b",
    );
    const planted = await mismatchedToolchain("toolchain");
    expect(planted.exit, planted.output).toBe(0);
  });

  it("refuses to run on a checkout whose tree isn't the requested one, and the control without the check runs on it", async ({
    expect,
  }) => {
    const kept = await wrongTree("");
    expect(kept.exit, kept.log).toBe(75);
    expect(kept.log).toMatch(
      /the checkout on w1-host has tree \w+, not the requested 0{40}/,
    );
    const planted = await wrongTree("tree-check");
    expect(planted.exit, planted.log).toBe(0);
  });

  it("runs the cleanups a job registers when its lease ends, and the control that skips them leaves the resource", async ({
    expect,
  }) => {
    expect(await isCleanedUp("")).toBe(true);
    expect(await isCleanedUp("cleanup")).toBe(false);
  });

  it("starts one agent fast job beside a running gate and holds the next, and the control without the reserve holds both", async ({
    expect,
  }) => {
    expect(await besideGate("")).toBe("started\n");
    expect(await besideGate("no-reserve")).toBe("");
  });

  it("keeps a job running through a worker restart and streams its whole log once, and the control without the restart grace loses it", async ({
    expect,
  }) => {
    const kept = await restartedWorker("");
    expect(kept.exit, kept.output).toBe(0);
    for (let line = 1; line <= 10; line++)
      expect(
        kept.output.split("\n").filter((text) => text === `line ${line}`),
      ).toHaveLength(1);
    const planted = await restartedWorker("no-restart-grace");
    expect(planted.exit, planted.output).toBe(75);
  });

  it("deploys the scheduler from the landed commit, not from the checkout it runs in, and the control that deploys the checkout ships unlanded code", ({
    expect,
  }) => {
    expect(deployed("")).toBe("landed\n");
    expect(deployed("deploy-worktree")).toBe("unlanded\n");
  });

  it("names the missing dimension when no worker can run a job", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--dim",
      "os=nowhere",
      "--wait",
      "20",
      "--",
      "true",
    ]);
    expect(await within(run.done, 6000), run.output()).toBe(75);
    expect(run.output()).toContain("no worker has os=nowhere");
    scheduler.stop();
  });
});
