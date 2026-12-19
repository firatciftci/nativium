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
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Run, Scheduler } from "./scheduler-fixture.ts";
import {
  children,
  CLIENT_TTL,
  cluster,
  CREDENTIAL,
  didHappen,
  guarded,
  hasSystemd,
  here,
  isAlive,
  killAll,
  made,
  marked,
  marker,
  nested,
  pids,
  SCALE,
  STOP_GRACE,
  STOPPED_SUITE,
  TTL,
  within,
} from "./scheduler-fixture.ts";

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
  const scale = 0.25;
  const scheduler = await cluster(plant, { scale });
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
  await within(waiter.done, ((CLIENT_TTL + STOP_GRACE) / SCALE) * scale + 6000);
  scheduler.stop();
  killAll(file);
  return waiter.output();
}

async function doesTreeOutliveKilledWorker(
  plant: string,
  signal: NodeJS.Signals,
): Promise<boolean> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  scheduler.run(["--", "sh", "-c", `sleep 60 & echo $! $$ > ${file}; wait`]);
  await didHappen(() => pids(file).length === 2, 10_000);
  worker.kill(signal);
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    8000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function restartedWorker(
  plant: string,
  signal: NodeJS.Signals,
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
  worker.kill(signal);
  await delay(500);
  await scheduler.worker("w1");
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function selectedReserve(
  plant: string,
  { isSwitchedOn, hasLinux }: { isSwitchedOn: boolean; hasLinux: boolean },
): Promise<string> {
  const scheduler = await cluster(plant);
  if (isSwitchedOn) writeFileSync(path.join(scheduler.root, "muktedir"), "");
  if (hasLinux) await scheduler.worker("lin", { dims: "os=linux" });
  await scheduler.worker("mac", {
    dims: "os=darwin",
    memory: 4000,
    parts: "mac part=300/full part=700,hosts=1000",
  });
  await delay(500);
  const line =
    scheduler
      .status()
      .split("\n")
      .find((text) => text.startsWith("worker mac ")) ?? "";
  scheduler.stop();
  return /with (\d+ MB) reserved/.exec(line)?.[1] ?? line;
}

function refusedArguments(
  plant: string,
): Array<{ call: string; status: number | null; output: string }> {
  const root = path.join(here, "..", "..");
  const calls: Array<Array<string>> = [
    ["scripts/fast-plan.ts", "--help"],
    ["scripts/scheduler/cli.ts", "run", "--bogus", "--", "true"],
    ["scripts/scheduler/cli.ts", "fast", "mac", "--bogus"],
    ["scripts/scheduler/cli.ts", "fast", "mac", "extra"],
    ["scripts/scheduler/cli.ts", "status", "--help"],
    ["scripts/scheduler/cli.ts", "gate", "abc", "--driver", "x", "--bogus"],
    ["scripts/scheduler/coordinator.ts", "--help"],
    ["scripts/scheduler/worker.ts", "--help"],
    ["scripts/scheduler/install.ts", "--help"],
  ];
  const home = mkdtempSync(path.join(os.tmpdir(), "scheduler-args-"));
  made.push(home);
  return calls.map((call) => {
    const result = spawnSync(process.execPath, call, {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        HOME: home,
        PATH: process.env.PATH ?? "",
        NATIVIUM_SCHEDULER_URL: "http://127.0.0.1:9",
        NATIVIUM_SCHEDULER_TOKEN: "none",
        NATIVIUM_SCHEDULER_PLANT: plant,
      },
    });
    return {
      call: call.join(" "),
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
    };
  });
}

function bundleLoads(plant: string): Array<string> {
  const root = path.join(here, "..", "..");
  const ref =
    execFileSync("git", ["-C", root, "stash", "create"], {
      encoding: "utf8",
    }).trim() || "HEAD";
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir } = bundle(${JSON.stringify(root)}, ${JSON.stringify(ref)}); process.stdout.write(dir);`;
  const dir = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  const failures: Array<string> = [];
  for (const [entry, args, expected] of [
    ["cli.ts", [], "usage: node scripts/scheduler/cli.ts"],
    [
      "coordinator.ts",
      ["--load-check"],
      "usage: node scripts/scheduler/coordinator.ts",
    ],
    ["worker.ts", ["--load-check"], "usage: node scripts/scheduler/worker.ts"],
  ] as const) {
    const result = spawnSync(
      process.execPath,
      [path.join("scripts", "scheduler", entry), ...args],
      {
        cwd: dir,
        encoding: "utf8",
        timeout: 20_000,
        env: { HOME: os.homedir(), PATH: process.env.PATH ?? "" },
      },
    );
    if (!result.stderr.includes(expected))
      failures.push(`${entry}: ${result.stderr.slice(0, 300)}`);
  }
  rmSync(dir, { recursive: true, force: true });
  return failures;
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
  writeFileSync(
    path.join(repo, "scripts", "scheduler", "worker.ts"),
    "landed\n",
  );
  writeFileSync(path.join(repo, "scripts", "fast-plan.ts"), "sizing\n");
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

async function deployedWhileRunning(
  plant: string,
): Promise<{
  drained: string;
  isFinishedFirst: boolean;
  first: { exit: number | null; output: string };
  second: { exit: number | null; output: string };
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const first = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo started; sleep 2; echo finished",
  ]);
  await didHappen(() => first.output().includes("started\n"), 10_000);
  const drainer = guarded(
    [
      "--input-type=module",
      "-e",
      `const { drain } = await import(${JSON.stringify(path.join(here, "install.ts"))}); await drain();`,
    ],
    { env: scheduler.env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let drained = "";
  drainer.stderr?.on("data", (data: Buffer) => {
    drained += data.toString();
  });
  let isExited = false;
  const drainExit = new Promise<number>((resolve) => {
    drainer.on("exit", (code) => {
      isExited = true;
      resolve(code ?? 1);
    });
  });
  await didHappen(() => isExited || drained.includes("waits for job"), 2000);
  const second = scheduler.run(["--", "echo", "second"]);
  await within(drainExit, 10_000);
  const isFinishedFirst = first.output().includes("finished\n");
  await scheduler.restart(300, "SIGTERM", () => {
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
    );
    db.exec(
      "ALTER TABLE jobs DROP COLUMN peak; ALTER TABLE jobs DROP COLUMN cpu; ALTER TABLE jobs DROP COLUMN load; PRAGMA user_version = 2;",
    );
    db.close();
  });
  const [firstExit, secondExit] = await Promise.all([
    within(first.done, 10_000),
    within(second.done, 10_000),
  ]);
  scheduler.stop();
  return {
    drained,
    isFinishedFirst,
    first: { exit: firstExit, output: first.output() },
    second: { exit: secondExit, output: second.output() },
  };
}

function fullAppend(plant: string): string {
  const code = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const ledger = new Ledger(process.argv[1]);
    ledger.db.exec("PRAGMA max_page_count = 40");
    ledger.db.prepare("INSERT INTO jobs (id, spec, state, submitted) VALUES (1, '{}', 'running', 0)").run();
    try {
      for (let i = 0; i < 50; i += 1) ledger.append(1, new Uint8Array(20000), true);
    } catch (error) {
      process.stdout.write(error.errcode + " " + error.message + (ledger.db.isTransaction ? " (in a transaction)" : ""));
    }`;
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-full-"));
  made.push(state);
  return execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code, state],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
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

function gateDriver(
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

function batches(root: string): Array<string> {
  const file = path.join(root, "batches");
  return existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter(Boolean)
    : [];
}

async function roleOnly(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const run = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  const exit = await within(run.done, 20_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function gatesTogether(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root);
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const rest: Array<ReturnType<typeof scheduler.gate>> = [];
  for (const head of ["h2", "h3"]) {
    const gate = scheduler.gate(head, driver);
    rest.push(gate);
    await didHappen(
      () => gate.output().includes("queued for the gate"),
      10_000,
    );
  }
  await Promise.all(
    [first, ...rest].map(async ({ done }) => within(done, 30_000)),
  );
  scheduler.stop();
  return batches(scheduler.root);
}

async function didGatesOverlap(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 2 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const second = scheduler.gate("h2", driver);
  await Promise.all([first.done, second.done]);
  scheduler.stop();
  return existsSync(path.join(scheduler.root, "overlaps"));
}

async function driverKilled(
  plant: string,
): Promise<{ exit: number | null; output: string; batches: Array<string> }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("d1", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 0, hangsOnce: true });
  const run = scheduler.gate("h1", driver, 300);
  await didHappen(() => existsSync(path.join(scheduler.root, "hung")), 10_000);
  first.kill("SIGKILL");
  await scheduler.worker("d2", { dims: "role=gate", slots: 1 });
  const exit = await within(run.done, 50_000);
  scheduler.stop();
  return { exit, output: run.output(), batches: batches(scheduler.root) };
}

async function clientLeftQueue(
  plant: string,
): Promise<{ exit: number | null; output: string; batches: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const leaving = scheduler.gate("h2", driver);
  const staying = scheduler.gate("h3", driver);
  await didHappen(
    () => leaving.output().includes("queued for the gate"),
    10_000,
  );
  await didHappen(
    () => staying.output().includes("queued for the gate"),
    10_000,
  );
  leaving.child.kill("SIGTERM");
  const exit = await within(staying.done, 30_000);
  await within(first.done, 10_000);
  scheduler.stop();
  return { exit, output: staying.output(), batches: batches(scheduler.root) };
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
  wanted = "gate",
): Promise<{ output: string; environment: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--class",
    wanted,
    "--env",
    "NATIVIUM_SCHEDULER_CLASS=gate",
    "--",
    "sh",
    "-c",
    "echo class=$NATIVIUM_SCHEDULER_CLASS",
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return {
    output: run.output(),
    environment: /class=\w+/.exec(run.output())?.[0] ?? "",
  };
}

async function lapsedLink(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  run.child.kill("SIGSTOP");
  await delay(CLIENT_TTL + 1500);
  run.child.kill("SIGCONT");
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function overCeiling(
  plant: string,
  option: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([option, "999999", "--", "true"]);
  const exit = await within(run.done, 10_000);
  scheduler.stop();
  return { exit, output: run.output() };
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

async function doesTreeOutliveLostCoordinator(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  scheduler.run(["--", "sh", "-c", `sleep 60 & echo $! $$ > ${file}; wait`]);
  await didHappen(() => pids(file).length === 2, 10_000);
  scheduler.stopCoordinator();
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    (600_000 + 30_000) * SCALE + STOP_GRACE + 4000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function leftAfterStop(plant: string): Promise<Array<string>> {
  const run = `stopped-${process.pid}-${plant || "kept"}-${Date.now()}`;
  const root = mkdtempSync(path.join(os.tmpdir(), "scheduler-stopped-"));
  made.push(root);
  const fd = openSync(path.join(root, "vitest.log"), "a");
  const suite = spawn(
    process.execPath,
    [
      path.join(here, "..", "..", "node_modules", "vitest", "vitest.mjs"),
      "run",
      path.join(here, "..", "scheduler.test.ts"),
      "-t",
      STOPPED_SUITE,
    ],
    {
      cwd: path.join(here, "..", ".."),
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: run,
        NATIVIUM_SCHEDULER_TEST_NESTED: "1",
        NATIVIUM_SCHEDULER_PLANT: plant,
        TMPDIR: root,
      },
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  children.push(suite);
  const hasJob = await didHappen(
    () => marked(run).some(({ command }) => command.includes("sleep 60")),
    60_000,
  );
  suite.kill("SIGTERM");
  await didHappen(
    () => suite.exitCode != null || suite.signalCode != null,
    20_000,
  );
  await didHappen(() => marked(run).length === 0, 8000);
  const left = marked(run);
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (!hasJob)
    throw new Error(
      `the stopped suite never ran its job: ${readFileSync(path.join(root, "vitest.log"), "utf8").slice(-2000)}`,
    );
  return left.map(({ command }) => command);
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

async function staged(
  plant: string,
  files: Record<string, string>,
  command: Array<string>,
  options: {
    tree?: string;
    hermes?: boolean;
    isPrivate?: boolean;
    spec?: Record<string, unknown>;
  } = {},
): Promise<{ exit: number | null; log: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    hermes: options.hermes === true,
    isPrivate: options.isPrivate === true,
  });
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
  scheduler.stop();
  return result;
}

const HEAVY_STUB = `import { spawnSync } from "node:child_process";
const [memory, command, ...rest] = process.argv.slice(2);
console.log(\`heavy \${memory} admitted=\${process.env.NATIVIUM_SCHEDULER_ADMITTED ?? ""} lock=\${process.env.SN_HEAVY_LOCK ?? ""}\`);
process.exit(spawnSync(command, rest, { stdio: "inherit" }).status ?? 1);
`;

async function privateJob(
  plant: string,
): Promise<{ checkout: string; bare: string }> {
  const env = { SN_HEAVY_LOCK: "held", NATIVIUM_SCHEDULER_ADMITTED: "1" };
  const [checkout, bare] = await Promise.all([
    staged(plant, { "scripts/heavy.ts": HEAVY_STUB }, ["echo", "ran"], {
      isPrivate: true,
      spec: { class: "gate", memory: 500, env },
    }),
    (async () => {
      const scheduler = await cluster(plant);
      await scheduler.worker("w1", { isPrivate: true });
      const result = await scheduler.submit({
        class: "fast",
        command: ["echo", "ran"],
        env,
      });
      scheduler.stop();
      return result;
    })(),
  ]);
  return {
    checkout: `exit ${checkout.exit}\n${checkout.log}`,
    bare: `exit ${bare.exit}\n${bare.log}`,
  };
}

async function wrongTree(
  plant: string,
): Promise<{ exit: number | null; log: string }> {
  return staged(plant, { file: "one\n" }, ["cat", "file"], {
    tree: "0".repeat(40),
  });
}

async function preparedHermes(
  plant: string,
): Promise<{ exit: number | null; log: string }> {
  return staged(
    plant,
    {
      ".gitignore": "hermes-installed\n",
      "scripts/hermes.ts":
        'import { writeFileSync } from "node:fs";\nexport function installHermes(): void {\n  writeFileSync("hermes-installed", "yes\\n");\n}\n',
    },
    ["cat", "hermes-installed"],
    { hermes: true },
  );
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

async function measuredGates(
  plant: string,
  existing?: Scheduler,
): Promise<Scheduler> {
  const scheduler = existing ?? (await cluster(plant));
  if (existing == null) await scheduler.worker("w1", { memory: 1000 });
  const gates = Array.from({ length: 5 }, () =>
    scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "100",
        "--label",
        "probe",
        "--",
        process.execPath,
        "-e",
        "const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    ),
  );
  await Promise.all(gates.map(async (gate) => gate.done));
  return scheduler;
}

async function reserveSwitch(
  plant: string,
): Promise<{ before: string; after: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000, parts: "probe=500" });
  const reserved = (): string =>
    /reserved for the gate \([^)]*\)/.exec(scheduler.status())?.[0] ?? "";
  const before = reserved();
  await measuredGates(plant, scheduler);
  const after = reserved();
  scheduler.stop();
  return { before, after };
}

async function footprintPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 2000 });
  const file = path.join(scheduler.root, "mapped");
  writeFileSync(file, Buffer.alloc(300e6, 1));
  const run = scheduler.run([
    "--",
    "/usr/bin/python3",
    "-I",
    "-c",
    `import mmap, time\ntime.sleep(2.5)\nf = open(${JSON.stringify(file)}, "rb")\nm = mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ)\ns = sum(m[i] for i in range(0, len(m), 16384))\ntime.sleep(4)`,
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

async function reservedForGate(plant: string): Promise<string> {
  const scheduler = await measuredGates(plant);
  const file = path.join(scheduler.root, "order");
  const job = (label: string, seconds: number): Array<string> => [
    "--",
    "sh",
    "-c",
    `echo ${label} >> ${file}; sleep ${seconds}`,
  ];
  const first = scheduler.run([
    "--class",
    "device",
    "--mem",
    "400",
    ...job("device", 4),
  ]);
  await didHappen(() => existsSync(file), 10_000);
  const second = scheduler.run([
    "--class",
    "device",
    "--mem",
    "400",
    ...job("device", 0),
  ]);
  await delay(1000);
  const gate = scheduler.run(
    ["--class", "gate", "--mem", "500", ...job("gate", 0)],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(gate.done, 10_000);
  await Promise.all([first.done, second.done]);
  scheduler.stop();
  return readFileSync(file, "utf8");
}

async function partsBesideAgent(
  plant: string,
): Promise<{ started: Array<number | null>; budget: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 20_000,
    parts: "fast mac=6000,hosts=4000",
  });
  const agentFile = path.join(scheduler.root, "agent");
  const agent = scheduler.run([
    "--class",
    "fast",
    "--mem",
    "7200",
    "--",
    "sh",
    "-c",
    `touch ${agentFile}; sleep 10`,
  ]);
  await didHappen(() => existsSync(agentFile), 10_000);
  const submitted = Date.now();
  const part = (label: string, memory: string): { file: string; run: Run } => {
    const file = path.join(scheduler.root, label.replaceAll(" ", "-"));
    const run = scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        memory,
        "--label",
        label,
        "--",
        "sh",
        "-c",
        `echo $NATIVIUM_JOB_MEMORY_MB > ${file}; sleep 6`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    return { file, run };
  };
  const parts = [part("fast mac", "15000"), part("compile-hosts ios", "8000")];
  const started = await Promise.all(
    parts.map(async ({ file }) =>
      (await didHappen(() => existsSync(file), 4000))
        ? Date.now() - submitted
        : null,
    ),
  );
  await Promise.all(
    [agent, ...parts.map(({ run }) => run)].map(async ({ done }) =>
      within(done, 20_000),
    ),
  );
  const budget = readFileSync(parts[0]?.file ?? "", "utf8").trim();
  scheduler.stop();
  return { started, budget };
}

async function refusedOversized(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 15_720, parts: "fast linux=7860" });
  const agentFile = path.join(scheduler.root, "agent");
  const agent = scheduler.run([
    "--class",
    "background",
    "--mem",
    "1000",
    "--",
    "sh",
    "-c",
    `touch ${agentFile}; sleep 12`,
  ]);
  await didHappen(() => existsSync(agentFile), 10_000);
  const run = scheduler.run([
    "--class",
    "fast",
    "--mem",
    "12000",
    "--wait",
    "8",
    "--",
    "true",
  ]);
  const exit = await within(run.done, 15_000);
  await within(agent.done, 15_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function changedRequest(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000, parts: "probe=500" });
  await measuredGates(plant, scheduler);
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "200",
      "--label",
      "probe",
      "--",
      process.execPath,
      "-e",
      "const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run.done, 10_000);
  await delay(1500);
  const reserved =
    /reserved for the gate \([^)]*\)/.exec(scheduler.status())?.[0] ?? "";
  scheduler.stop();
  return reserved;
}

async function flooredParts(
  plant: string,
  host: {
    memory: number;
    parts: string;
    floor: number;
    part: string;
    agent: string;
  },
): Promise<{ status: string; budget: string; agent: number | null }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: host.memory,
    parts: host.parts,
    floor: host.floor,
  });
  const file = path.join(scheduler.root, "budget");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "14000",
      "--label",
      host.part,
      "--",
      "sh",
      "-c",
      `echo $NATIVIUM_JOB_MEMORY_MB > ${file}; sleep 4`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await didHappen(() => existsSync(file), 10_000);
  const status = scheduler.status();
  const agent = scheduler.run([
    "--class",
    "fast",
    "--mem",
    host.agent,
    "--",
    "true",
  ]);
  const agentExit = await within(agent.done, 15_000);
  await within(gate.done, 15_000);
  scheduler.stop();
  return {
    status: /reserved for the gate \([^)]*\)/.exec(status)?.[0] ?? "",
    budget: readFileSync(file, "utf8").trim(),
    agent: agentExit,
  };
}

async function clampedEstimate(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 700, parts: "probe=500" });
  for (let round = 0; round < 5; round++) {
    const run = scheduler.run([
      "--mem",
      "100",
      "--label",
      "measured",
      "--",
      process.execPath,
      "-e",
      "const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
    ]);
    await within(run.done, 20_000);
  }
  const run = scheduler.run([
    "--mem",
    "100",
    "--label",
    "measured",
    "--wait",
    "8",
    "--",
    "sh",
    "-c",
    "echo budget=$NATIVIUM_JOB_MEMORY_MB",
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return run.output();
}

async function backfilled(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 8000, slots: 6 });
  const order = path.join(scheduler.root, "order");
  const release = path.join(scheduler.root, "release");
  const held = `while [ ! -f ${release} ]; do sleep 0.1; done`;
  const job = (
    label: string,
    memory: number,
    command: string,
    extra: Array<string> = [],
  ): Run =>
    scheduler.run([
      ...extra,
      "--mem",
      String(memory),
      "--label",
      label,
      "--",
      "sh",
      "-c",
      `echo ${label} >> ${order}; ${command}`,
    ]);
  const lines = (): Array<string> =>
    existsSync(order) ? readFileSync(order, "utf8").trim().split("\n") : [];
  const holder = job("holder", 4000, held, [
    "--class",
    "device",
    "--limit",
    "600",
  ]);
  await didHappen(() => lines().includes("holder"), 10_000);
  const head = job("head", 4500, "true", ["--class", "device"]);
  await didHappen(() => head.output().includes("waiting"), 10_000);
  const isSettled = async (label: string, run: Run): Promise<boolean> =>
    didHappen(
      () =>
        lines().includes(label) ||
        run.output().includes(plant === "" ? "would start later" : "waiting"),
      10_000,
    );
  await isSettled(
    "fits",
    job("fits", 1000, `while ! grep -qx head ${order}; do sleep 0.1; done`, [
      "--class",
      "background",
    ]),
  );
  const delays = job("delays", 3000, "true", ["--class", "background"]);
  await isSettled("delays", delays);
  const short = job("short", 3000, "true", [
    "--class",
    "background",
    "--limit",
    "20",
  ]);
  await isSettled("short", short);
  writeFileSync(release, "");
  await Promise.all(
    [holder, head, delays, short].map(async ({ done }) => within(done, 20_000)),
  );
  scheduler.stop();
  return lines();
}

async function shortPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "systemd", memory: 8000 });
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    "const held = Buffer.alloc(4000e6, 1); setTimeout(() => held.length, 200)",
  ]);
  await within(run.done, 30_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

const JOB_KEY = path.join(os.homedir(), ".ssh", "nativium-jobs");

function hasJobKey(): boolean {
  return process.platform === "darwin" && existsSync(JOB_KEY);
}

function viaJobKey(command: string): string {
  try {
    return execFileSync(
      "/usr/bin/ssh",
      [
        "-T",
        "-i",
        JOB_KEY,
        "-o",
        "BatchMode=yes",
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        `UserKnownHostsFile=${JOB_KEY}.known_hosts`,
        "localhost",
        command,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 },
    );
  } catch (error) {
    const { stdout = "", stderr = "" } = error as {
      stdout?: string;
      stderr?: string;
    };
    return `${stdout}${stderr}`;
  }
}

function launched(plant: string, command: string): string {
  try {
    return execFileSync(
      "/bin/sh",
      [path.join(import.meta.dirname, "scheduler", "job-launcher.sh")],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          SSH_ORIGINAL_COMMAND: command,
          NATIVIUM_SCHEDULER_PLANT: plant,
        },
      },
    );
  } catch (error) {
    const { stdout = "", stderr = "" } = error as {
      stdout?: string;
      stderr?: string;
    };
    return `${stdout}${stderr}`;
  }
}

function responsibleOf(output: string): number {
  return Number(/^pid \d+ responsible (\d+) /m.exec(output)?.[1] ?? -1);
}

async function tccRequest(
  plant: string,
): Promise<{ output: string; own: number }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { jobSsh: JOB_KEY });
  const probe = path.join(scheduler.root, "tcc-probe");
  execFileSync("xcrun", [
    "swiftc",
    "-O",
    path.join(import.meta.dirname, "scheduler", "tcc-probe.swift"),
    "-o",
    probe,
  ]);
  const own = responsibleOf(execFileSync(probe, { encoding: "utf8" }));
  const run = scheduler.run([
    "--",
    probe,
    ...(plant === "" ? ["request"] : []),
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return { output: run.output(), own };
}

async function partsBesideFullSlots(
  plant: string,
): Promise<Array<number | null>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 20_000,
    slots: 3,
    parts: "fast mac=1000,hosts=1000",
  });
  const agentFile = path.join(scheduler.root, "agents");
  const agents = ["device", "fast", "background"].map((klass) =>
    scheduler.run([
      "--class",
      klass,
      "--mem",
      "500",
      "--",
      "sh",
      "-c",
      `echo ${klass} >> ${agentFile}; sleep 8`,
    ]),
  );
  await didHappen(() => existsSync(agentFile), 10_000);
  await delay(1000);
  const submitted = Date.now();
  const parts = ["fast mac", "compile-hosts ios"].map((label) => {
    const file = path.join(scheduler.root, label.replaceAll(" ", "-"));
    const run = scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "500",
        "--label",
        label,
        "--",
        "sh",
        "-c",
        `touch ${file}; sleep 1`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    return { file, run };
  });
  const started = await Promise.all(
    parts.map(async ({ file }) =>
      (await didHappen(() => existsSync(file), 3000))
        ? Date.now() - submitted
        : null,
    ),
  );
  await Promise.all(
    [...agents, ...parts.map(({ run }) => run)].map(async ({ done }) =>
      within(done, 40_000),
    ),
  );
  scheduler.stop();
  return started;
}

async function coldRuns(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const outputs: Array<string> = [];
  for (let round = 0; round < 2; round++) {
    const run = scheduler.run(
      ["--here", "--limit", "20", "--", "sh", "-c", "sleep 2; echo built"],
      { CWD: repo },
    );
    const exit = await within(run.done, 30_000);
    outputs.push(
      `${exit} ${run.output().includes("built\n") ? "built" : "stopped"}`,
    );
  }
  scheduler.stop();
  return outputs;
}

function pickedOnKarger(plant: string): {
  order: Array<number>;
  picked: number | null;
} {
  const code = `
    const { byRank, pick } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, label, minutesAgo, state = "queued") => ({
      id, class: cls, label, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 900, memory: 3000, declared: 3000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1,
      submitted: now - minutesAgo * 60000, started: state === "queued" ? null : now - minutesAgo * 60000,
      exit: null, uploaded: 0, size: 0, cpu: 0,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 3, capacity: 20000, level: 100, seen: now, parts: [], floor: 8000, estimates: { "fast mac": 4000 }, gateSlots: 2, reserve: 12000, reserveSource: "",
    };
    const queued = [job(155, "device", "ios", 15), job(156, "device", "ios", 14), job(171, "gate", "fast mac", 0)];
    const running = [job(167, "fast", "speed", 7, "running")];
    const picked = pick(queued, worker, running, now);
    process.stdout.write(JSON.stringify({ order: queued.toSorted(byRank(now)).map(({ id }) => id), picked: picked?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { order: Array<number>; picked: number | null };
}

async function shownMemory(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 8000, parts: "fast mac=1000" });
  const file = path.join(scheduler.root, "started");
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "3000",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `touch ${file}; sleep 2`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await didHappen(() => existsSync(file), 10_000);
  const status = scheduler.status();
  await within(run.done, 10_000);
  scheduler.stop();
  return status;
}

async function gateCap(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 4000, parts: "fast linux=100" });
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "300",
      "--label",
      "fast linux",
      "--",
      "timeout",
      "20",
      process.execPath,
      "-e",
      "const held = []; for (let i = 0; i < 6; i++) held.push(Buffer.alloc(50e6, 1)); setTimeout(() => held.length, 7000)",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  const exit = await within(run.done, 30_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

const JOB_142 = {
  shown: "MemoryPeak=6442450944\nResult=oom-kill\n",
  journal:
    "Dec 19 10:17:17 muktedir systemd[1616]: Started nativium-job-142-1-da9468df.service - [systemd-run] /usr/bin/env -i HOME=/home/firatciftci\nDec 19 10:18:26 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: systemd-oomd killed some process(es) in this unit.\nDec 19 10:18:26 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: Main process exited, code=killed, status=9/KILL\nDec 19 10:18:27 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: Failed with result 'oom-kill'.\n",
};

function classified(
  plant: string,
  recorded: { shown: string; journal: string },
): { exit: number; report: string } | null {
  const code = `const { classifyKill } = await import(${JSON.stringify(path.join(here, "kills.ts"))}); process.stdout.write(JSON.stringify(classifyKill({ id: 142, host: "muktedir", peak: 5733, memory: 6000, ...${JSON.stringify(recorded)} })));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { exit: number; report: string } | null;
}

async function cappedJob(
  plant: string,
  supervisor: string,
  {
    scale,
    held = "const held = []; for (let i = 0; i < 12; i++) held.push(Buffer.alloc(50e6, 1)); setTimeout(() => held.length, 8000)",
  }: { scale?: number; held?: string } = {},
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale });
  await scheduler.worker("w1", { supervisor, memory: 4000 });
  const run = scheduler.run([
    "--mem",
    "200",
    "--",
    "timeout",
    "20",
    process.execPath,
    "-e",
    held,
  ]);
  const exit = await within(run.done, 30_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function leakedEnvironment(
  plant: string,
  supervisor: string,
): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor, env: { PLANTED_LEAK: "1" } });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo leak=$PLANTED_LEAK runtime=$XDG_RUNTIME_DIR",
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return /^leak=\S* runtime=\S*$/m.exec(run.output())?.[0] ?? "";
}

async function oversized(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await measuredGates(plant);
  const run = scheduler.run([
    "--class",
    "background",
    "--mem",
    "900",
    "--alone",
    "--wait",
    "40",
    "--",
    "true",
  ]);
  const exit = await within(run.done, 6000);
  const short = scheduler.run([
    "--class",
    "background",
    "--mem",
    "900",
    "--alone",
    "--limit",
    "60",
    "--",
    "true",
  ]);
  const shortExit = await within(short.done, 6000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit: shortExit === 0 ? exit : -1, output: run.output() };
}

async function sizedFromPeaks(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000 });
  const small = (command: string): Run =>
    scheduler.run([
      "--label",
      "small",
      "--mem",
      "800",
      "--",
      "sh",
      "-c",
      command,
    ]);
  for (let round = 0; round < 5; round++) await small("sleep 0.6").done;
  const file = path.join(scheduler.root, "events");
  const both = [1, 2].map(() =>
    small(`echo start >> ${file}; sleep 1; echo end >> ${file}`),
  );
  await Promise.all(both.map(async (run) => within(run.done, 20_000)));
  scheduler.stop();
  const events = readFileSync(file, "utf8").split("\n");
  return events.indexOf("end");
}

const XCRUN = `#!/bin/sh
state=STATE
[ "$1" = simctl ] || exit 1
shift
case "$1" in
  list)
    printf '{"devices":{"fake":['
    sep=""
    for file in "$state"/sims/*; do
      [ -e "$file" ] || continue
      printf '%s{"udid":"%s","state":"%s"}' "$sep" "$(basename "$file")" "$(cat "$file")"
      sep=","
    done
    printf ']}}
' ;;
  shutdown) [ ! -e "$state/stuck" ] && [ -e "$state/sims/$2" ] && echo Shutdown > "$state/sims/$2" ;;
  delete) [ ! -e "$state/stuck" ] && rm -f "$state/sims/$2" ;;
  get_app_container) [ -e "$state/sims/$2" ] && [ -e "$state/apps/$2/$3" ] ;;
  uninstall) [ ! -e "$state/stuck" ] && rm -f "$state/apps/$2/$3" ;;
  *) exit 1 ;;
esac
`;

const ADB = `#!/bin/sh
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
case "$1 $2 $3" in
  "shell pm list") for file in "$state/adb/$serial"/*; do [ -e "$file" ] && echo "package:$(basename "$file")"; done; exit 0 ;;
  "uninstall "*) [ ! -e "$state/stuck" ] && rm -f "$state/adb/$serial/$2" ;;
  *) exit 1 ;;
esac
`;

function fakeDevices(root: string): {
  state: string;
  env: Record<string, string>;
} {
  const state = path.join(root, "devices");
  const bin = path.join(root, "bin");
  for (const dir of [bin, path.join(state, "sims"), path.join(state, "adb")])
    mkdirSync(dir, { recursive: true });
  for (const [name, text] of [
    ["xcrun", XCRUN],
    ["adb", ADB],
  ] as const)
    writeFileSync(
      path.join(bin, name),
      text.replace("STATE", () => state),
      { mode: 0o755 },
    );
  return { state, env: { PATH: `${bin}:${process.env.PATH ?? ""}` } };
}

async function cleanedDevices(
  plant: string,
): Promise<{ left: Array<string>; output: string }> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  await scheduler.worker("w1", {
    devices: "sn-ios=ios:2,sn-android=android:1",
    env,
  });
  const emulator = path.join(state, "adb", "emulator-5554");
  mkdirSync(emulator);
  writeFileSync(path.join(emulator, "com.android.chrome"), "");
  const run = scheduler.run([
    "--device",
    "sn-ios",
    "--device",
    "sn-android",
    "--",
    "sh",
    "-c",
    `echo Booted > ${state}/sims/CLONE-1; touch ${emulator}/dev.nativium.left ${emulator}/org.test.app; printf 'ios CLONE-1\nandroid emulator-5554\napp android emulator-5554 org.test.app\n' >> "$NATIVIUM_JOB_DEVICES"; echo "leased $NATIVIUM_SCHEDULER_DEVICES"`,
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  const left = [
    "sims/CLONE-1",
    "adb/emulator-5554/dev.nativium.left",
    "adb/emulator-5554/org.test.app",
    "adb/emulator-5554/com.android.chrome",
  ].filter((file) => existsSync(path.join(state, file)));
  return { left, output: run.output() };
}

function leasing(wait: number): Array<string> {
  return ["--device", "sn-ios", "--wait", String(wait), "--", "true"];
}

async function heldBack(
  plant: string,
): Promise<{ second: number | null; third: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  await scheduler.worker("w1", { devices: "sn-ios=ios:1", env });
  writeFileSync(path.join(state, "stuck"), "");
  const first = scheduler.run([
    "--device",
    "sn-ios",
    "--",
    "sh",
    "-c",
    `echo Booted > ${state}/sims/CLONE-2; echo "ios CLONE-2" >> "$NATIVIUM_JOB_DEVICES"`,
  ]);
  await within(first.done, 10_000);
  const second = scheduler.run(leasing(40));
  const secondExit = await within(second.done, 6000);
  rmSync(path.join(state, "stuck"));
  const third = scheduler.run(leasing(200));
  const thirdExit = await within(third.done, 15_000);
  scheduler.stop();
  return {
    second: secondExit,
    third: thirdExit,
    output: first.output() + second.output(),
  };
}

async function leased(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    slots: 6,
    devices: "sn-a=android:1,sn-b=android:1",
  });
  const file = path.join(scheduler.root, "order");
  const job = (device: string, label: string, seconds = 0): Run =>
    scheduler.run([
      "--device",
      device,
      "--",
      "sh",
      "-c",
      `echo ${label} >> ${file}; sleep ${seconds}`,
    ]);
  const first = job("sn-a", "a1", 3);
  await didHappen(() => existsSync(file), 10_000);
  const second = job("sn-a", "a2");
  const other = job("sn-b", "b", 3);
  await delay(1000);
  const exclusive = job("adb", "adb");
  await delay(1000);
  const early = readFileSync(file, "utf8").split("\n").filter(Boolean);
  await Promise.all(
    [first, second, other, exclusive].map(async (run) => run.done),
  );
  scheduler.stop();
  const named = [
    /device sn-a is leased by job \d+/.test(second.output()),
    /adb needs every android device on the host to itself, and job \d+/.test(
      exclusive.output(),
    ),
  ];
  return `${early.toSorted((a, b) => a.localeCompare(b)).join(" ")} | ${named.join(" ")}`;
}

async function portBlocks(
  plant: string,
): Promise<{ held: number; blocks: Array<string> }> {
  const scheduler = await cluster(plant);
  const base = 30_000 + Math.floor(Math.random() * 400) * 50;
  const holder = net.createServer();
  await new Promise<void>((resolve) => {
    holder.listen(base + 3, resolve);
  });
  await scheduler.worker("w1", { portBase: base });
  const runs = [1, 2].map(() =>
    scheduler.run([
      "--",
      "sh",
      "-c",
      'echo "ports $NATIVIUM_SCHEDULER_PORTS"; sleep 2',
    ]),
  );
  await Promise.all(runs.map(async ({ done }) => within(done, 20_000)));
  holder.close();
  scheduler.stop();
  return {
    held: base,
    blocks: runs.map(
      (run) => /ports (\d+-\d+)/.exec(run.output())?.[1] ?? run.output(),
    ),
  };
}

function cpuOf(output: string): number {
  return Number(/(\d+) CPU seconds/.exec(output)?.[1] ?? -1);
}

const BUSY = "while (process.cpuUsage().user < 2.5e6);";

const DEVICE_BUSY = String.raw`const { appendFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const [udid, group] = process.argv.slice(1);
const used = () => {
  let total = 0;
  for (const line of execFileSync("ps", ["-A", "-o", "pgid=,time="], { encoding: "utf8" }).split("\n")) {
    const [pgid, time = ""] = line.trim().split(/\s+/);
    if (pgid !== group) continue;
    let seconds = 0;
    for (const part of time.split(":")) seconds = seconds * 60 + Number(part);
    total += seconds;
  }
  return total;
};
appendFileSync(process.env.NATIVIUM_JOB_DEVICES, "ios " + udid + "\n");
const start = used();
while (used() - start < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);`;

async function stoppedCpu(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--limit",
    "200",
    "--",
    process.execPath,
    "-e",
    `${BUSY} setInterval(() => {}, 1000);`,
  ]);
  await within(run.done, 25_000);
  scheduler.stop();
  return cpuOf(run.output());
}

async function measuredCpu(
  plant: string,
  supervisor: string,
): Promise<{ own: number; device: number; status: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    supervisor,
    env: fakeDevices(scheduler.root).env,
  });
  const udid = `TEST-DEVICE-${path.basename(scheduler.root)}`;
  const device = guarded(
    [
      "-e",
      "for (;;) { const end = Date.now() + 10; while (Date.now() < end); }",
      udid,
    ],
    {
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: marker(scheduler.root),
      },
    },
  );
  await delay(500);
  const own = scheduler.run(["--", process.execPath, "-e", BUSY]);
  await within(own.done, 20_000);
  const registered = scheduler.run([
    "--",
    process.execPath,
    "-e",
    DEVICE_BUSY,
    udid,
    String(device.pid),
  ]);
  await within(registered.done, 20_000);
  device.kill("SIGKILL");
  const status = scheduler.status();
  scheduler.stop();
  return {
    own: cpuOf(own.output()),
    device: cpuOf(registered.output()),
    status,
  };
}

async function devicePeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { env: fakeDevices(scheduler.root).env });
  const udid = `TEST-DEVICE-${path.basename(scheduler.root)}`;
  const device = guarded(
    [
      "-e",
      "const held = Buffer.alloc(200e6, 1); setInterval(() => held.length, 1000)",
      udid,
    ],
    {
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: marker(scheduler.root),
      },
    },
  );
  await delay(500);
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo "ios ${udid}" >> "$NATIVIUM_JOB_DEVICES"; sleep 2`,
  ]);
  await within(run.done, 10_000);
  device.kill("SIGKILL");
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

async function cachedPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "systemd" });
  const file = path.join(scheduler.root, "cached");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `head -c 400000000 /dev/zero > ${file}; cat ${file} > /dev/null; sleep 2; rm ${file}`,
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

async function detachedPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "group" });
  const held =
    "const held = Buffer.alloc(200e6, 1); setTimeout(() => held.length, 2000)";
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(held)}], { detached: true, stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1))`,
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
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

function committedRepo(root: string, files?: Record<string, string>): string {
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

async function fullFast(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await Promise.all([
    scheduler.worker("mac", { dims: "os=darwin", memory: 20_000 }),
    scheduler.worker("linux", { dims: "os=linux", memory: 20_000 }),
  ]);
  const repo = committedRepo(scheduler.root, {
    ".gitignore": "node_modules\n",
    "pnpm-lock.yaml":
      "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n",
    "package.json": JSON.stringify({
      name: "full",
      private: true,
      scripts: { fast: 'echo "part=$NATIVIUM_FAST_PART os=$(uname -s)"' },
    }),
  });
  const client = guarded(
    [path.join(here, "cli.ts"), "fast", "full", "--checkout", "full"],
    { cwd: repo, env: { ...scheduler.env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  client.stdout?.on("data", (data: Buffer) => {
    output += String(data);
  });
  client.stderr?.on("data", (data: Buffer) => {
    output += String(data);
  });
  await within(
    new Promise((resolve) => {
      client.on("close", resolve);
    }),
    20_000,
  );
  scheduler.stop();
  return output;
}

async function hereOutput(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const run = scheduler.run(
    [
      "--class",
      "device",
      "--here",
      "--",
      "sh",
      "-c",
      "basename $PWD; cat file",
    ],
    { CWD: repo },
  );
  await run.done;
  scheduler.stop();
  return run.output();
}

describe.concurrent("the scheduler", () => {
  it("runs a job on a snapshot of the client's worktree, uncommitted changes included, and passes its output and exit code through", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const repo = committedRepo(scheduler.root);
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

  it("runs an unpartitioned fast on a Mac worker for fast full, with no NATIVIUM_FAST_PART, and the control that partitions it runs only the Mac part", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      fullFast(""),
      fullFast("full-partitioned"),
    ]);
    expect(kept, kept).toContain(`part= os=${os.type()}`);
    expect(kept).toMatch(/started on mac-host/);
    expect(planted).toContain("part=mac");
  });

  it("runs a job with --here on a snapshot of the client's worktree in a checkout named for the worktree and the class, and the control that drops --here runs it outside any checkout", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      hereOutput(""),
      hereOutput("here"),
    ]);
    expect(kept).toMatch(/^repo-device\ncommitted$/m);
    expect(planted).not.toContain("committed");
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
    const [kept, planted] = await Promise.all([
      budgetFreedEarly(""),
      budgetFreedEarly("early-release"),
    ]);
    expect(kept).toContain("checked");
    expect(kept).not.toMatch(/^alive \d+$/m);
    expect(planted).toMatch(/^alive \d+$/m);
  });

  it("stops a job's process tree when its worker is killed or stopped and doesn't come back, and the control whose jobs don't watch their worker leaves them running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveKilledWorker("", "SIGKILL"),
        doesTreeOutliveKilledWorker("", "SIGTERM"),
        doesTreeOutliveKilledWorker("unbound", "SIGTERM"),
      ]),
    ).toEqual([false, false, true]);
  });

  it("stops a job once its worker has lost the coordinator for longer than the job's client waits, and the control without that bound leaves it running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveLostCoordinator(""),
        doesTreeOutliveLostCoordinator("abandon"),
      ]),
    ).toEqual([false, true]);
  }, 90_000);

  it.skipIf(nested != null)(
    "leaves no process of its run behind when the suite is stopped with SIGTERM mid-run, and the control without process groups leaves its coordinator, worker, and job",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        leftAfterStop(""),
        leftAfterStop("unguarded"),
      ]);
      expect(kept).toEqual([]);
      expect(planted.length, planted.join("\n")).toBeGreaterThan(0);
    },
    120_000,
  );

  it.runIf(nested != null)(STOPPED_SUITE, async () => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      'sleep 60; : "$1"',
      "sh",
      `NATIVIUM_SCHEDULER_TEST_RUN=${marker(scheduler.root)}`,
    ]);
    await within(run.done, 25_000);
    scheduler.stop();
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
    const [kept, planted] = await Promise.all([
      expiredOnce(""),
      expiredOnce("worker-lease"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w1-host, attempt 1: the worker's lease expired \(no heartbeat for 120 s\); retrying once/,
    );
    expect(kept.output).toContain("started on w2-host (attempt 2");
    expect(kept.left).toEqual([]);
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
    expect(kept.environment).toBe("class=fast");
    const planted = await claimedGate("gate-identity");
    expect(planted.output).not.toContain("without the gate's credential");
    expect(planted.environment).toBe("class=gate");
  });

  it("gives a job its own class in NATIVIUM_SCHEDULER_CLASS over a stray one in its environment, and the control lets the stray one through", async ({
    expect,
  }) => {
    const kept = await claimedGate("", "fast");
    expect(kept.environment).toBe("class=fast");
    const planted = await claimedGate("class-env", "fast");
    expect(planted.environment).toBe("class=gate");
  });

  it("tells a job the memory it was granted in NATIVIUM_JOB_MEMORY_MB, so a fast part can size its parallelism to it", async ({
    expect,
  }) => {
    const scheduler = await cluster("");
    await scheduler.worker("w1", { memory: 2000 });
    const run = scheduler.run([
      "--mem",
      "700",
      "--",
      "sh",
      "-c",
      "echo memory=$NATIVIUM_JOB_MEMORY_MB",
    ]);
    await within(run.done, 10_000);
    scheduler.stop();
    expect(run.output()).toContain("memory=700\n");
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
    expect(planted.output).toMatch(
      /link to the coordinator was lost|lease expired/,
    );
  });

  it("refuses a job with an infrastructure failure naming the ledger when it can't write it", async ({
    expect,
  }) => {
    const scheduler = await cluster("ledger-full");
    await scheduler.worker("w1");
    const run = scheduler.run(["--", "echo", "x".repeat(60_000)]);
    expect(await within(run.done, 6000), run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: the scheduler's ledger in .* can't be written \(.*\), and its disk has [\d.]+ MB free; free space there/,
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
    const [killed, stopped, planted] = await Promise.all([
      restartedWorker("", "SIGKILL"),
      restartedWorker("", "SIGTERM"),
      restartedWorker("no-restart-grace", "SIGKILL"),
    ]);
    for (const kept of [killed, stopped]) {
      expect(kept.exit, kept.output).toBe(0);
      for (let line = 1; line <= 10; line++)
        expect(
          kept.output.split("\n").filter((text) => text === `line ${line}`),
        ).toHaveLength(1);
    }
    expect(planted.exit, planted.output).toBe(75);
  });

  it("reserves the alternative the muktedir switch selects: the mac part when it's on with a Linux worker online, and the full part when it's off or no Linux worker is online, and the control that reserves every alternative's largest reserves the full part when it's on", async ({
    expect,
  }) => {
    const [on, off, offline, planted] = await Promise.all([
      selectedReserve("", { isSwitchedOn: true, hasLinux: true }),
      selectedReserve("", { isSwitchedOn: false, hasLinux: true }),
      selectedReserve("", { isSwitchedOn: true, hasLinux: false }),
      selectedReserve("reserve-every-alternative", {
        isSwitchedOn: true,
        hasLinux: true,
      }),
    ]);
    expect([on, off, offline]).toEqual(["1300 MB", "1700 MB", "1700 MB"]);
    expect(planted).toBe("1700 MB");
  });

  it("refuses an unknown argument to fast-plan.ts, cli.ts, coordinator.ts, worker.ts, and install.ts with exit 2 and a usage line before starting anything, and the lenient control exits 0", ({
    expect,
  }) => {
    for (const { call, status, output } of refusedArguments("")) {
      expect(status, `${call}\n${output}`).toBe(2);
      expect(output, call).toContain("usage: node scripts/");
      expect(output, call).not.toContain("fast: ");
      expect(output, call).not.toContain("infrastructure failure");
    }
    for (const { call, status } of refusedArguments("lenient-args"))
      expect(status, call).toBe(0);
  });

  it("loads every entry point of the deploy bundle install.ts builds, and the control whose bundle leaves out fast-plan.ts can't load cli.ts", ({
    expect,
  }) => {
    expect(bundleLoads("")).toEqual([]);
    const planted = bundleLoads("bundle-without-fast-plan");
    expect(planted).toHaveLength(1);
    expect(planted[0]).toMatch(/^cli\.ts: .*ERR_MODULE_NOT_FOUND/s);
  });

  it("deploys the scheduler from the landed commit, not from the checkout it runs in, and the control that deploys the checkout ships unlanded code", ({
    expect,
  }) => {
    expect(deployed("")).toBe("landed\n");
    expect(deployed("deploy-worktree")).toBe("unlanded\n");
  });

  it("installs Hermes into the checkout from the host's build cache on a worker that runs with --hermes, and the control without it leaves the checkout without Hermes", async ({
    expect,
  }) => {
    const kept = await preparedHermes("");
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.log).toContain("yes");
    const planted = await preparedHermes("hermes");
    expect(planted.exit, planted.log).not.toBe(0);
  });

  it("runs a job larger than the room outside the gate's reservation alone only with a short run limit, and the control lets a long one take the host", async ({
    expect,
  }) => {
    const kept = await oversized("");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /900 MB is more than the \d+ MB outside the gate's \d+ MB reservation, and a job that large may run alone only with a run limit of at most 300 s/,
    );
    const planted = await oversized("oversized");
    expect(planted.exit, planted.output).toBe(0);
  });

  it("admits a job at the memory its last runs measured rather than the memory it declares, and the control that trusts declarations holds the second job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      sizedFromPeaks(""),
      sizedFromPeaks("declared"),
    ]);
    expect(kept).toBe(2);
    expect(planted).toBe(1);
  });

  it("runs a private worker's job under its checkout's heavy.ts in heavy.ts's own queue, with the job's own admission and heavy.ts lock dropped, refuses a job with no heavy.ts to run under, and the control that runs jobs directly takes capacity outside heavy.ts", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      privateJob(""),
      privateJob("private-direct"),
    ]);
    expect(kept.checkout).toMatch(/^exit 0\n/);
    expect(kept.checkout).toContain("heavy --mem=500 admitted= lock=\nran");
    expect(kept.bare).toMatch(/^exit 2\n/);
    expect(kept.bare).toContain("refused: worker w1 is private");
    expect(kept.bare).not.toContain("ran\n");
    expect(planted.checkout).not.toContain("heavy --mem");
    expect(planted.bare).toMatch(/^exit 0\n/);
  });

  it.runIf(hasSystemd)(
    "counts a systemd job's anonymous memory in its peak, not the page cache of files it writes, and the control that counts the unit's whole MemoryCurrent counts the cache",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        cachedPeak(""),
        cachedPeak("cache-peak"),
      ]);
      expect(kept).toBeGreaterThanOrEqual(0);
      expect(kept).toBeLessThan(150);
      expect(planted - kept).toBeGreaterThan(200);
    },
  );

  it("counts a job's descendants in their own process groups in its peak memory, and the control that counts only the job's group misses them", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      detachedPeak(""),
      detachedPeak("group-peak"),
    ]);
    expect(kept).toBeGreaterThan(200);
    expect(planted).toBeGreaterThanOrEqual(0);
    expect(planted).toBeLessThan(150);
  });

  it("counts a device registered with a job's lease, outside its process tree, in the job's peak memory, and the control that skips devices misses it", async ({
    expect,
  }) => {
    expect(await devicePeak("")).toBeGreaterThan(150);
    const planted = await devicePeak("device-memory");
    expect(planted).toBeGreaterThanOrEqual(0);
    expect(planted).toBeLessThan(100);
  });

  it("records a job's CPU seconds from its own processes and from the device it registered, and the host's load at its end, which status shows for the last hour, and the controls that skip each miss it", async ({
    expect,
  }) => {
    const [kept, noJob, noDevice, noLoad] = await Promise.all([
      measuredCpu("", "group"),
      measuredCpu("no-job-cpu", "group"),
      measuredCpu("device-cpu", "group"),
      measuredCpu("no-end-load", "group"),
    ]);
    expect(kept.own).toBeGreaterThanOrEqual(2);
    expect(kept.device).toBeGreaterThanOrEqual(2);
    expect(kept.status).toMatch(
      /host load at the end of its last hour's 2 jobs: median \d+\.\d, max \d+\.\d/,
    );
    expect(noJob.own).toBeLessThan(1);
    expect(noDevice.device).toBeLessThan(1);
    expect(noLoad.status).not.toContain("host load");
  });

  it("counts the CPU of a job stopped at its run limit, sampled from its process tree since its shell never reports it, and the control that counts only what the shell reports records none", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stoppedCpu(""),
      stoppedCpu("no-tree-cpu"),
    ]);
    expect(kept).toBeGreaterThanOrEqual(2);
    expect(planted).toBeLessThan(1);
  });

  it.runIf(hasSystemd)(
    "records a systemd job's CPU seconds from its unit, and the control that skips it records none",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        measuredCpu("", "systemd"),
        measuredCpu("no-job-cpu", "systemd"),
      ]);
      expect(kept.own).toBeGreaterThanOrEqual(2);
      expect(planted.own).toBeLessThan(1);
    },
  );

  it("gives each running job its own block of 20 ports in NATIVIUM_SCHEDULER_PORTS, skipping a block another process holds, and the control with fixed ports gives every job the same block", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      portBlocks(""),
      portBlocks("fixed-ports"),
    ]);
    const { held, blocks } = kept;
    expect(blocks.toSorted((left, right) => left.localeCompare(right))).toEqual(
      [`${held + 20}-${held + 39}`, `${held + 40}-${held + 59}`],
    );
    expect(planted.blocks).toEqual([
      `${planted.held}-${planted.held + 19}`,
      `${planted.held}-${planted.held + 19}`,
    ]);
  });

  it("keeps a reservation for the gate on each host, so a gate starts beside running device jobs, and the control without it makes the gate wait them out", async ({
    expect,
  }) => {
    expect(await reservedForGate("")).toBe("device\ngate\ndevice\n");
    expect(await reservedForGate("no-gate-reserve")).toBe(
      "device\ndevice\ngate\n",
    );
  });

  it("ends a job whose client lost its link past the client lease as an infrastructure failure naming the link, and the control ends it as if its client had stopped", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      lapsedLink(""),
      lapsedLink("lapse-exit"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ .*: its client's link to the coordinator was lost for \d+ s, longer than the 30 s a job waits for its client/,
    );
    expect(planted.exit, planted.output).toBe(143);
  });

  it("refuses a run limit or wait above its class's ceiling, naming the ceiling, and the control without ceilings accepts them", async ({
    expect,
  }) => {
    const [limit, wait, planted] = await Promise.all([
      overCeiling("", "--limit"),
      overCeiling("", "--wait"),
      overCeiling("no-ceiling", "--limit"),
    ]);
    expect(limit.exit, limit.output).toBe(2);
    expect(limit.output).toContain(
      "refused: a fast job's run limit is at most 1800 s, and this one asked for 999999 s",
    );
    expect(wait.exit, wait.output).toBe(2);
    expect(wait.output).toContain(
      "refused: a fast job's wait is at most 1800 s, and this one asked for 999999 s",
    );
    expect(planted.exit, planted.output).toBe(0);
  });

  it("drains a deploy until its running job ends, then migrates the ledger keeping the job queued meanwhile, and the controls deploy at once and drop the queued job", async ({
    expect,
  }) => {
    const [kept, early, dropped] = await Promise.all([
      deployedWhileRunning(""),
      deployedWhileRunning("no-drain"),
      deployedWhileRunning("schema-drop"),
    ]);
    expect(kept.drained).toMatch(
      /the deploy waits for job 1 \(sh -c echo started; sleep 2; echo finished\) on w1, running \d+ s of its 1800 s run limit/,
    );
    expect(kept.isFinishedFirst, kept.first.output).toBe(true);
    expect(kept.first.exit, kept.first.output).toBe(0);
    expect(kept.first.output).toMatch(/started\nfinished\n/);
    expect(kept.second.exit, kept.second.output).toBe(0);
    expect(kept.second.output).toContain("second\n");
    expect(early.isFinishedFirst, early.drained).toBe(false);
    expect(dropped.second.exit, dropped.second.output).not.toBe(0);
  });

  it("keeps a full ledger's own error when SQLite already rolled its transaction back, and the control masks it with a rollback outside a transaction", ({
    expect,
  }) => {
    expect(fullAppend("")).toBe("13 database or disk is full");
    expect(fullAppend("rollback")).toBe(
      "1 cannot rollback - no transaction is active",
    );
  });

  it("verifies each registered device's cleanup by kind when its lease ends and cleans up what the job left, and the control without the check leaves the clone, the test apps, and the app", async ({
    expect,
  }) => {
    const kept = await cleanedDevices("");
    expect(kept.left, kept.output).toEqual([
      "adb/emulator-5554/com.android.chrome",
    ]);
    expect(kept.output).toContain("leased sn-ios sn-android");
    expect(kept.output).toMatch(
      /recovered: on w1-host, simulator CLONE-1 is still there \(Booted\)/,
    );
    expect(kept.output).toMatch(/, [1-9]\d* recover(?:y|ies)\n/);
    const planted = await cleanedDevices("device-check");
    expect(planted.left, planted.output).toHaveLength(4);
    const uncounted = await cleanedDevices("uncounted-recovery");
    expect(uncounted.output).toContain(", 0 recoveries\n");
  });

  it("holds a device back while its cleanup check fails and leases it again once the check passes, and the control without the check leases the dirty device", async ({
    expect,
  }) => {
    const kept = await heldBack("");
    expect(kept.second, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /infrastructure failure: on w1-host, simulator CLONE-2 is still there \(Booted\), and a clone must be deleted when its job ends; sn-ios stays held back until it passes/,
    );
    expect(kept.output).toContain(
      "device sn-ios is held back until its cleanup check passes",
    );
    expect(kept.third, kept.output).toBe(0);
    const planted = await heldBack("device-check");
    expect(planted.second, planted.output).toBe(0);
  });

  it("leases each device to as many jobs as the worker offers, an exclusive resource to one job with no other device of its platform, and names the holder, and the control without leases runs them all at once", async ({
    expect,
  }) => {
    expect(await leased("")).toBe("a1 b | true true");
    expect(await leased("device-lease")).toBe("a1 a2 adb b | false false");
  });

  it("starts a gate's Mac part and hosts build within seconds of each other beside a 7200 MB agent on a 20000 MB host, each holding its own part's estimate and told it in NATIVIUM_JOB_MEMORY_MB, and the control with one reservation per host runs them in series", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      partsBesideAgent(""),
      partsBesideAgent("host-reserve"),
    ]);
    for (const started of kept.started) {
      expect(started).not.toBeNull();
      expect(started).toBeLessThan(3000);
    }
    expect(kept.budget).toBe("6000");
    expect(planted.started).toContain(null);
  });

  it("seeds each gate part's estimate until five of its runs are measured, then 1.1 times their largest peak, shown in status, and the control that never switches keeps the seed", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reserveSwitch(""),
      reserveSwitch("unmeasured-reserve"),
    ]);
    expect(kept.before).toBe(
      "reserved for the gate (probe 500 MB, seed, 0 of 5 measured)",
    );
    const measured =
      /^reserved for the gate \(probe \d+ MB, 1\.1 × (\d+) MB from 5 gates at its 100 MB request\)$/.exec(
        kept.after,
      );
    expect(Number(measured?.[1])).toBeGreaterThan(250);
    expect(planted.after).toBe(
      "reserved for the gate (probe 500 MB, seed, 5 of 5 measured at its 100 MB request)",
    );
  });

  it("refuses at submit, with exit 75 naming the request, the host, and the room, a job that can never fit beside the gate's reservation, and the control queues it until its wait runs out", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      refusedOversized(""),
      refusedOversized("queue-oversized"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain(
      "this fast job asks for 12000 MB, more than will ever fit outside the gate's reservation: w1-host has 7860 MB beside its 7860 MB reservation; ask for at most 7860 MB",
    );
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toContain("waited 8 s without starting");
    expect(kept.output).not.toContain("waiting");
  });

  it("measures a gate part only at its current request, so a changed request starts from the seed, and the control that pools every request keeps the old measurement", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      changedRequest(""),
      changedRequest("any-request"),
    ]);
    expect(kept).toBe(
      "reserved for the gate (probe 500 MB, seed, 1 of 5 measured at its 200 MB request)",
    );
    expect(planted).toMatch(
      /^reserved for the gate \(probe \d+ MB, 1\.1 × \d+ MB from 6 gates at its 200 MB request\)$/,
    );
  });

  it("never reserves past the agents' floor, warning in status and throttling the gate parts to what's left, so a 6000 MB agent still runs on a 15720 MB host and an 8000 MB agent beside a 15564 MB fast full estimate on a 20000 MB host, and the control without the floor refuses the agent", async ({
    expect,
  }) => {
    const muktedir = {
      memory: 15_720,
      parts: "fast linux=14000",
      floor: 6000,
      part: "fast linux",
      agent: "6000",
    };
    const karger = {
      memory: 20_000,
      parts: "fast mac=6000/fast full=15564,hosts=4000",
      floor: 8000,
      part: "fast full",
      agent: "8000",
    };
    const [kept, planted, keptKarger, plantedKarger] = await Promise.all([
      flooredParts("", muktedir),
      flooredParts("no-agent-floor", muktedir),
      flooredParts("", karger),
      flooredParts("no-agent-floor", karger),
    ]);
    expect(kept.status).toContain(
      "warning: the parts want 14000 MB, which would leave agents less than their 6000 MB floor, so each part runs throttled within fast linux 9720 MB",
    );
    expect(kept.budget).toBe("9720");
    expect(kept.agent).toBe(0);
    expect(planted.budget).toBe("14000");
    expect(planted.agent).toBe(75);
    expect(keptKarger.status).toContain(
      "warning: the parts want 19564 MB, which would leave agents less than their 8000 MB floor, so each part runs throttled within fast mac 3680 MB, fast full 9546 MB, hosts 2453 MB",
    );
    expect(keptKarger.budget).toBe("9546");
    expect(keptKarger.agent).toBe(0);
    expect(plantedKarger.budget).toBe("15564");
    expect(plantedKarger.agent).toBe(75);
  });

  it("admits an agent job whose measured estimate is over the room outside the gate's reservation at the room, telling it that budget, and the control that keeps the estimate never starts it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      clampedEstimate(""),
      clampedEstimate("unclamped"),
    ]);
    expect(kept).toContain("budget=200\n");
    expect(planted).not.toContain("budget=");
    expect(planted).toContain("waited 8 s without starting");
  });

  it("starts a job past a higher-ranked job that can't start when it doesn't delay that job's start, because the head still fits beside it or it ends first, and holds one that would delay it, and the control without backfill holds them all while the greedy control starts the one that delays it", async ({
    expect,
  }) => {
    const [kept, held, greedy] = await Promise.all([
      backfilled(""),
      backfilled("no-backfill"),
      backfilled("greedy-backfill"),
    ]);
    expect(kept).toEqual(["holder", "fits", "short", "head", "delays"]);
    expect(held.slice(0, 2)).toEqual(["holder", "head"]);
    expect(greedy.indexOf("delays")).toBeLessThan(greedy.indexOf("head"));
  });

  it.runIf(hasSystemd)(
    "reports a systemd job that holds 4000 MB for 200 ms at no less than 3800 MB, and the control that samples only with each poll misses it",
    async ({ expect }) => {
      const kept = await shortPeak("");
      const planted = await shortPeak("slow-peak");
      expect(kept).toBeGreaterThanOrEqual(3800);
      expect(planted).toBeLessThan(3800);
    },
  );

  it("starts only a job folder's start.sh through the job key's forced command, refusing any other command, and the control without the check runs it", ({
    expect,
  }) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "nativium-launcher-"));
    writeFileSync(path.join(dir, "start.sh"), "echo started\n");
    expect(launched("", `start ${dir}`)).toBe("started\n");
    expect(launched("", "id")).toContain('job launcher: refused "id"');
    expect(launched("", `start ${dir}/../..`)).toContain(
      "job launcher: refused",
    );
    expect(launched("open-launcher", "id")).toMatch(/^uid=/);
    rmSync(dir, { recursive: true, force: true });
  });

  it.runIf(hasJobKey())(
    "runs a Mac job over ssh to localhost, so an Apple platform binary is responsible for it and a microphone request is denied within a second with no TCC prompt, and the control that spawns it directly leaves it the worker's responsibility",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        tccRequest(""),
        tccRequest("no-job-ssh"),
      ]);
      expect(kept.output).toMatch(
        /^pid \d+ responsible \d+ \/usr\/libexec\/sshd-session$/m,
      );
      expect(responsibleOf(kept.output)).not.toBe(kept.own);
      const elapsed = Number(
        /^microphone denied in (\d+) ms$/m.exec(kept.output)?.[1] ?? -1,
      );
      expect(elapsed, kept.output).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThan(1000);
      expect(responsibleOf(planted.output), planted.output).toBe(planted.own);
      expect(viaJobKey("id")).toContain('job launcher: refused "id"');
    },
  );

  it("keeps a slot for each gate part, so a gate's parts start within seconds while every other slot is taken, and the control without kept slots makes them wait", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      partsBesideFullSlots(""),
      partsBesideFullSlots("no-gate-slots"),
    ]);
    for (const started of kept) {
      expect(started).not.toBeNull();
      expect(started).toBeLessThan(3000);
    }
    expect(planted).toContain(null);
  });

  it("gives a run in a checkout with no build stamp a cold run limit once, then the class's limit, and the control without the cold limit stops the cold run", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      coldRuns(""),
      coldRuns("no-cold-limit"),
    ]);
    expect(kept).toEqual(["0 built", "124 stopped"]);
    expect(planted[0]).toBe("124 stopped");
  });

  it.runIf(hasSystemd)(
    "kills a systemd job at its unit's MemoryMax of 1.5 times its budget and reports it as exceeding its memory cap, not as a worker restart, and the control without the cap lets it finish",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        cappedJob("", "systemd"),
        cappedJob("no-memory-cap", "systemd"),
      ]);
      expect(kept.exit, kept.output).toBe(137);
      expect(kept.output).toMatch(
        /job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the kernel at its unit's MemoryMax/,
      );
      expect(kept.output).not.toContain("worker stopped or restarted");
      expect(planted.exit, planted.output).toBe(0);
    },
  );

  it("keeps a gate job above device jobs aged past ten minutes, so it starts at once on its reserved slot while they wait on the full agent slot, and lets a gate pass a job it can't wait on; the controls that age jobs above the gate and hold a gate behind a skipped job leave it queued", ({
    expect,
  }) => {
    expect(pickedOnKarger("")).toEqual({ order: [171, 155, 156], picked: 171 });
    expect(pickedOnKarger("aged-above-gate")).toEqual({
      order: [155, 156, 171],
      picked: 171,
    });
    expect(
      pickedOnKarger("aged-above-gate,gate-behind-skipped").picked,
    ).toBeNull();
  });

  it("shows a running job's grant, request, and estimate separately in status, and the control that leaves out the grant shows only the request and the estimate", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      shownMemory(""),
      shownMemory("request-as-grant"),
    ]);
    expect(kept).toMatch(
      /^job \d+ running gate fast mac on w1, attempt 1, granted 1000 MB, requested 3000 MB, estimated \d+ MB$/m,
    );
    expect(planted).not.toContain("granted");
  });

  it("caps a gate part at 1.5 times its request when the estimate it was granted is smaller, and the control that caps at the grant kills it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      gateCap(""),
      gateCap("granted-cap"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(planted.exit, planted.output).toBe(137);
    expect(planted.output).toContain("cap 150 MB (1.5 × budget 100 MB)");
  });

  it("classifies job 142's recorded systemd-oomd kill below its cap as host pressure with exit 75 and a kill at the cap as exceeding it with exit 137, and the control that swaps the two classes reports each as the other", ({
    expect,
  }) => {
    const capped = {
      shown: "MemoryPeak=9437184000\nResult=oom-kill\n",
      journal: JOB_142.journal.replace(/\n[^\n]*systemd-oomd killed[^\n]*/, ""),
    };
    const pressure = classified("", JOB_142);
    expect(pressure?.exit).toBe(75);
    expect(pressure?.report).toContain(
      "systemd-oomd killed job 142 on muktedir under host-wide memory pressure, below its cap: peak 6144 MB of its 6000 MB budget (cap 9000 MB)",
    );
    const atCap = classified("", capped);
    expect(atCap?.exit).toBe(137);
    expect(atCap?.report).toContain(
      "job 142 exceeded its memory cap: peak 9000 MB, cap 9000 MB (1.5 × budget 6000 MB), killed by the kernel at its unit's MemoryMax",
    );
    expect(
      classified("", { shown: "Result=success\n", journal: "" }),
    ).toBeNull();
    expect(classified("swapped-kills", JOB_142)?.exit).toBe(137);
    expect(classified("swapped-kills", capped)?.exit).toBe(75);
  });

  it("kills a job whose summed memory stays above 1.5 times its budget for 5 s under the process-group supervisor and reports it as exceeding its memory cap, and the control without the cap lets it finish", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      cappedJob("", "group"),
      cappedJob("no-memory-cap", "group"),
    ]);
    expect(kept.exit, kept.output).toBe(137);
    expect(kept.output).toMatch(
      /job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the worker after it stayed above its cap for 5 s/,
    );
    expect(planted.exit, planted.output).toBe(0);
  });

  it.runIf(process.platform === "darwin")(
    "kills a Mac job that holds 768 MB for 10 s on a 200 MB budget, sampling its tree every second, and the control that samples only with each poll lets it finish",
    async ({ expect }) => {
      const held = {
        scale: 1,
        held: "const held = Buffer.alloc(768e6, 1); setTimeout(() => held.length, 10_000)",
      };
      const [kept, planted] = await Promise.all([
        cappedJob("", "group", held),
        cappedJob("poll-sample", "group", held),
      ]);
      expect(kept.exit, kept.output).toBe(137);
      expect(kept.output).toMatch(
        /job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the worker after it stayed above its cap for 5 s/,
      );
      expect(planted.exit, planted.output).toBe(0);
    },
  );

  it("runs a job with the environment the worker builds, not the worker's own, and the control that inherits it lets a planted variable through", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      leakedEnvironment("", "group"),
      leakedEnvironment("inherit-env", "group"),
    ]);
    expect(kept).toMatch(/^leak= /);
    expect(planted).toMatch(/^leak=1 /);
  });

  it.runIf(hasSystemd)(
    "runs a systemd job without the user manager's environment, and the control that inherits it passes XDG_RUNTIME_DIR through",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        leakedEnvironment("", "systemd"),
        leakedEnvironment("inherit-env", "systemd"),
      ]);
      expect(kept).toBe("leak= runtime=");
      expect(planted).toMatch(/^leak= runtime=\/run\//);
    },
  );

  it.runIf(process.platform === "darwin")(
    "measures a Mac job by its physical footprint, not the file pages it maps, and the control that sums resident memory counts the mapped file",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        footprintPeak(""),
        footprintPeak("rss-peak"),
      ]);
      expect(kept).toBeGreaterThanOrEqual(0);
      expect(kept).toBeLessThan(100);
      expect(planted - kept).toBeGreaterThan(200);
    },
  );

  it("runs only jobs that ask for a worker's role on that worker, and the control that ignores roles runs an ordinary job on the gate driver", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      roleOnly(""),
      roleOnly("shared-role"),
    ]);
    expect(kept.exit).toBe(75);
    expect(kept.output).not.toMatch(/^ran$/m);
    expect(planted.exit).toBe(0);
    expect(planted.output).toMatch(/^ran$/m);
  });

  it("batches every head queued while a gate batch runs into the next batch, and the control that batches one head at a time runs three batches", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      gatesTogether(""),
      gatesTogether("batch-per-head"),
    ]);
    expect(kept).toEqual(["h1", "h2 h3"]);
    expect(planted).toEqual(["h1", "h2", "h3"]);
  });

  it("never starts a second gate batch beside a running one, even on a driver with a free slot, and the control that allows two runs them together", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      didGatesOverlap(""),
      didGatesOverlap("two-batches"),
    ]);
    expect(kept).toBe(false);
    expect(planted).toBe(true);
  });

  it("puts a killed gate driver's heads back in the queue once its lease lapses, and the next batch tests them, and the control that doesn't requeue leaves the head waiting", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      driverKilled(""),
      driverKilled("no-requeue"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("landed h1");
    expect(kept.batches).toEqual(["h1", "h1"]);
    expect(planted.exit).toBe(75);
    expect(planted.batches).toEqual(["h1"]);
  }, 60_000);

  it("takes a head whose client stopped out of the gate queue and leaves the other queued heads, and the control that drops the whole queue drops them too", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      clientLeftQueue(""),
      clientLeftQueue("drop-queue"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("landed h3");
    expect(kept.batches).toEqual(["h1", "h3"]);
    expect(planted.exit).toBe(75);
    expect(planted.output).toContain("left the gate queue");
    expect(planted.batches).toEqual(["h1"]);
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
