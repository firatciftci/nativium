import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import type { Probed } from "./probe.ts";
import type { Run, Scheduler } from "./scheduler-fixture.ts";
import { ranTo } from "./probe.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  fakeDevices,
  guarded,
  isAlive,
  killAll,
  marker,
  pids,
  reached,
} from "./scheduler-fixture.ts";

function isRunning(pid: number): boolean {
  try {
    return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], {
      encoding: "utf8",
    })
      .trimStart()
      .startsWith("Z");
  } catch {
    return false;
  }
}

export async function recorded(
  scheduler: { status: () => string },
  run: Run,
): Promise<void> {
  await reached(
    () => /^scheduler: job \d+ /m.test(run.output()),
    60_000,
    run.output,
  );
  const id = /^scheduler: job (\d+) /m.exec(run.output())?.[1];
  await reached(
    () =>
      !new RegExp(`^job ${id} (?:queued|running|stopping) `, "m").test(
        scheduler.status(),
      ),
    60_000,
    () => scheduler.status(),
  );
}

export async function placed(
  scheduler: { status: () => string },
  runs: Array<Run>,
): Promise<number> {
  let started = 0;
  const isPlaced = (): boolean => {
    const lines = scheduler.status().split("\n");
    started = 0;
    for (const run of runs) {
      const id = /^scheduler: job (\d+) /m.exec(run.output())?.[1];
      const line = lines.find((text) => text.startsWith(`job ${id} `));
      if (id == null || line == null) return false;
      if (/^job \d+ (?:running|done) /.test(line)) started += 1;
      else if (
        !/^job \d+ queued .*estimated \d+ MB[^:]*: /.test(line) ||
        /: (?:about to start|queued behind (?!.*can't start yet))/.test(line)
      )
        return false;
    }
    return true;
  };
  await reached(isPlaced, 60_000, () => scheduler.status());
  return started;
}

export async function treeOf(
  file: string,
  size: number,
  ms: number,
  shown: () => string,
): Promise<{
  left: (isLive?: (pid: number) => boolean) => Array<number>;
  isGone: (ms: number) => Promise<boolean>;
}> {
  await reached(() => pids(file).length >= size, ms, shown);
  const left = (isLive = isAlive): Array<number> => {
    const found = pids(file);
    if (found.length < size)
      throw new Error(`${file} lists ${found.length} of ${size} processes`);
    return found.filter((pid) => isLive(pid));
  };
  return {
    left,
    isGone: async (limit) => didHappen(() => left().length === 0, limit),
  };
}

export async function restartedBeside(
  plant: string,
  leave: (jobs: string) => () => void,
): Promise<{ isUp: boolean; log: string }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  first.kill("SIGKILL");
  await reached(
    () => !isAlive(first.pid ?? 0),
    5000,
    () => scheduler.status(),
  );
  const undo = leave(path.join(scheduler.root, "w1", "jobs"));
  try {
    const second = await scheduler.worker("w1", { connectWithin: 0 });
    const log = (): string =>
      readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
    const isUp =
      (await didHappen(() => log().split("connected").length > 2, 10_000)) &&
      second.exitCode == null;
    return { isUp, log: log() };
  } finally {
    undo();
  }
}

export async function doesTreeOutliveStoppedClient(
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
  const tree = await treeOf(file, 2, 30_000, run.output);
  run.child.kill("SIGTERM");
  await recorded(scheduler, run);
  const isGone = tree.left(isRunning).length === 0;
  scheduler.stop();
  killAll(file);
  return !isGone;
}

export function mustStart(output: string): void {
  if (!output.includes("started\n"))
    throw new Error(`the job never started its command:\n${output}`);
}

export async function measuredGates(
  plant: string,
  existing?: Scheduler,
): Promise<Scheduler> {
  const scheduler = existing ?? (await cluster(plant));
  if (existing == null)
    await scheduler.worker("w1", { memory: 1000, parts: "probe=100" });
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
        "console.log('started'); const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    ),
  );
  await Promise.all(gates.map(async (gate) => gate.done));
  for (const gate of gates) mustStart(gate.output());
  return scheduler;
}

export async function cappedJob(
  plant: string,
  supervisor: string,
  {
    scale,
    held = "const held = []; for (let i = 0; i < 12; i++) held.push(Buffer.alloc(50e6, 1)); setTimeout(() => held.length, 8000)",
  }: { scale?: number; held?: string } = {},
): Promise<{ exit: number | null; output: string; killed: boolean }> {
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
    `console.log("started"); ${held}`,
  ]);
  const exit = await run.done;
  scheduler.stop();
  mustStart(run.output());
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"), {
    readOnly: true,
  });
  const row = db.prepare("SELECT killed FROM jobs WHERE id = 1").get();
  db.close();
  return { exit, output: run.output(), killed: row?.killed === 1 };
}

export async function leakedEnvironment(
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
  await run.done;
  scheduler.stop();
  return /^leak=\S* runtime=\S*$/m.exec(run.output())?.[0] ?? "";
}

export function peakOf(result: Probed, marker: string): number {
  ranTo(result, marker);
  const peak = /peak memory (\d+) MB/.exec(result.output)?.[1];
  if (peak == null)
    throw new Error(`the run printed no peak memory line:\n${result.output}`);
  return Number(peak);
}

export function cpuOf(output: string): number {
  const seconds = /(\d+) CPU seconds/.exec(output)?.[1];
  if (seconds == null)
    throw new Error(
      `the run printed no CPU seconds line, so it never reached its end:\n${output}`,
    );
  return Number(seconds);
}

const BUSY = 'while (process.cpuUsage().user < 2.5e6); console.log("burned");';

const DEVICE_BUSY = [
  'const { appendFileSync, existsSync, writeFileSync } = require("node:fs");',
  "const [udid, registered, burned] = process.argv.slice(1);",
  'appendFileSync(process.env.NATIVIUM_JOB_DEVICES, "ios " + udid + String.fromCharCode(10));',
  'writeFileSync(registered, "");',
  "while (!existsSync(burned)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);",
  'console.log("burned");',
].join(" ");

const DEVICE = [
  'const { existsSync, writeFileSync } = require("node:fs");',
  "const [registered, burned] = process.argv.slice(2);",
  "let start = null;",
  "for (;;) {",
  "const end = Date.now() + 10; while (Date.now() < end);",
  "if (start == null && existsSync(registered)) start = process.cpuUsage().user;",
  'if (start != null && process.cpuUsage().user - start >= 3e6) writeFileSync(burned, "");',
  "}",
].join(" ");

export async function measuredCpu(
  plant: string,
  supervisor: string,
  { hasDevice = true }: { hasDevice?: boolean } = {},
): Promise<{ own: number; device: number; status: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    supervisor,
    env: fakeDevices(scheduler.root).env,
  });
  const own = scheduler.run(["--", process.execPath, "-e", BUSY]);
  ranTo({ exit: await own.done, output: own.output() }, "burned");
  let registered: Run | null = null;
  if (hasDevice) {
    const udid = `TEST-DEVICE-${path.basename(scheduler.root)}`;
    const signals = ["registered", "burned"].map((name) =>
      path.join(scheduler.root, name),
    );
    const device = guarded(["-e", DEVICE, udid, ...signals], {
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: marker(scheduler.root),
      },
    });
    registered = scheduler.run([
      "--",
      process.execPath,
      "-e",
      DEVICE_BUSY,
      udid,
      ...signals,
    ]);
    const exit = await registered.done;
    device.kill("SIGKILL");
    ranTo({ exit, output: registered.output() }, "burned");
  }
  const status = scheduler.status();
  scheduler.stop();
  return {
    own: cpuOf(own.output()),
    device: registered == null ? 0 : cpuOf(registered.output()),
    status,
  };
}
