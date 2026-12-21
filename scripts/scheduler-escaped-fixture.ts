import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { onTestFinished } from "vitest";
import { recorded } from "./scheduler-arms-fixture.ts";
import {
  cluster as bareCluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
} from "./scheduler-fixture.ts";

export function runningIn(root: string): Array<number> {
  const inside = `${realpathSync(root)}${path.sep}`;
  if (process.platform === "linux")
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .filter((pid) => {
        try {
          return `${readlinkSync(`/proc/${pid}/cwd`)}${path.sep}`.startsWith(
            inside,
          );
        } catch {
          return false;
        }
      });
  const { stdout, error, signal } = spawnSync(
    "lsof",
    ["-w", "-a", "-u", String(process.getuid?.() ?? 0), "-d", "cwd", "-Fpn"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (
    error != null ||
    signal != null ||
    !stdout.split("\n").includes(`p${process.pid}`)
  )
    throw new Error("lsof didn't list the processes' working directories");
  const found: Array<number> = [];
  let pid = 0;
  for (const line of stdout.split("\n"))
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (
      line.startsWith("n") &&
      `${line.slice(1)}${path.sep}`.startsWith(inside)
    )
      found.push(pid);
  return found;
}

export async function endAll(root: string): Promise<void> {
  let empty = 0;
  const areEnded = (): boolean => {
    const left = runningIn(root);
    empty = left.length === 0 ? empty + 1 : 0;
    for (const pid of left)
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    return empty > 1;
  };
  if (!(await didHappen(areEnded, 20_000)))
    throw new Error(
      `the test left ${runningIn(root).join(", ")} running in ${root}`,
    );
}

export async function cluster(
  ...options: Parameters<typeof bareCluster>
): Promise<Awaited<ReturnType<typeof bareCluster>>> {
  const scheduler = await bareCluster(...options);
  onTestFinished(async () => {
    scheduler.stop();
    await endAll(scheduler.root);
  }, 30_000);
  return scheduler;
}

export function detached(
  command: Array<string>,
  file: string,
  { after = "", argv0 = command[0] ?? "" } = {},
): string {
  const [program = "", ...args] = command;
  return String.raw`const child = require("node:child_process").spawn(${JSON.stringify(program)}, ${JSON.stringify(args)}, { detached: true, stdio: "ignore", argv0: ${JSON.stringify(argv0)} }); require("node:fs").appendFileSync(${JSON.stringify(file)}, child.pid + "\n"); child.unref(); ${after}`;
}

export async function leftover(
  plant: string,
  count: number,
  command: (file: string) => Array<string>,
  { stop = (_root: string): void => {}, isCanceled = false, scale = 0.05 } = {},
): Promise<{ left: number; root: string; output: string; log: string }> {
  const scheduler = await cluster(plant, { scale });
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run(["--", ...command(file)]);
  try {
    if (!(await didHappen(() => pids(file).length === count, 30_000)))
      throw new Error(`the job never started its processes: ${run.output()}`);
    await delay(500);
    stop(scheduler.root);
    if (isCanceled) run.child.kill("SIGTERM");
    await recorded(scheduler, run);
    const left = pids(file).filter((pid) => isAlive(pid)).length;
    const log = readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
    return { left, root: scheduler.root, output: run.output(), log };
  } finally {
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

export function afterRemembered(pid: string, then: string): string {
  return `{ const poll = setInterval(() => { try { const { readFileSync } = require("node:fs"); if (!JSON.parse(readFileSync(require("node:path").join(process.env.NATIVIUM_JOB_REPORT, "..", "family"), "utf8")).some((member) => member.pid === ${pid})) return; clearInterval(poll); ${then} } catch {} }, 50); }`;
}

export const TRAPPED = [
  "/bin/sh",
  "-c",
  'trap "" TERM; while :; do /bin/sleep 1; done',
];

export type Remembered = Array<{ pid: number; start: string }>;

export function familyIn(root: string, key = "1-1"): Remembered {
  const file = path.join(root, "w1", "jobs", key, "family");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Remembered)
    : [];
}

export async function rememberedStray(
  root: string,
  file: string,
  key = "1-1",
): Promise<Array<number>> {
  const isRemembered = (): boolean =>
    pids(file).length === 1 &&
    familyIn(root, key).some(({ pid }) => pids(file).includes(pid));
  if (!(await didHappen(isRemembered, 30_000)))
    throw new Error("the worker never listed the job's stray process");
  return pids(file);
}

export function shimmedPs(root: string, condition: string): { PATH: string } {
  const shims = path.join(root, "shims");
  mkdirSync(shims);
  writeFileSync(
    path.join(shims, "ps"),
    `#!/bin/sh\n${condition} 2>/dev/null && kill -9 $$\nexec /bin/ps "$@"\n`,
    { mode: 0o755 },
  );
  return { PATH: `${shims}:${process.env.PATH ?? ""}` };
}

function stillRunning(members: Remembered): Array<number> {
  const { stdout } = spawnSync("ps", ["-A", "-o", "pid=,lstart="], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  const running = new Set(
    stdout.split("\n").map((line) => `${line.trim()} UTC`),
  );
  return members
    .filter(({ pid, start }) => running.has(`${pid} ${start}`))
    .map(({ pid }) => pid);
}

function reportingRetry(first: string, file: string, report: string): string {
  return String.raw`const fs = require("node:fs"); if (fs.existsSync(${JSON.stringify(file)})) { const pid = Number(fs.readFileSync(${JSON.stringify(file)}, "utf8").split("\n", 1)[0]); let found = pid > 1 ? "running" : "no pid"; try { process.kill(pid, 0); } catch (error) { found = error.code === "ESRCH" ? "gone" : error.code; } fs.writeFileSync(${JSON.stringify(report)}, found); setInterval(() => {}, 1000); } else { ${first} }`;
}

export async function abandoned(
  plant: string,
  failing:
    | "never"
    | "once"
    | "once by environment"
    | "throughout"
    | "whole listings" = "never",
  lost: "nothing" | "family and launcher" = "nothing",
): Promise<{
  isStrayAlive: boolean;
  strayAtRetry: string;
  isLauncherAlive: boolean;
  hasLauncherEnded: boolean;
  isHeld: boolean;
  isFreed: boolean;
  log: string;
}> {
  const scheduler = await cluster(plant);
  const devices = "sn-android=android:1";
  const worker = await scheduler.worker("w1", { devices });
  const file = path.join(scheduler.root, "pids");
  const report = path.join(scheduler.root, "stray-at-retry");
  const run = scheduler.run([
    "--device",
    "sn-android",
    "--mem",
    "500",
    "--",
    process.execPath,
    "-e",
    reportingRetry(
      detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
      file,
      report,
    ),
  ]);
  const [stray = 0] = await rememberedStray(scheduler.root, file);
  const members = familyIn(scheduler.root);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const strayAtRetry = (): string =>
    existsSync(report) ? readFileSync(report, "utf8") : "";
  const hasRetried = (): boolean =>
    run.output().includes("started on w1-host (attempt 2, ");
  const hasReported = (): boolean => strayAtRetry() !== "";
  try {
    worker.kill("SIGKILL");
    const local = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
    const record = path.join(path.dirname(local), "launch.json");
    const launch = JSON.parse(readFileSync(record, "utf8")) as { pid: number };
    if (lost === "family and launcher") {
      rmSync(path.join(path.dirname(local), "family"));
      const start = members.find(({ pid }) => pid === launch.pid)?.start ?? "";
      writeFileSync(
        record,
        JSON.stringify({ ...launch, leader: null, started: Date.parse(start) }),
      );
    }
    const flag = path.join(scheduler.root, "failing");
    if (failing !== "never") writeFileSync(flag, "");
    const condition = {
      never: "false",
      once: `[ "$1$2" = -A-o ] && rm ${flag}`,
      "once by environment": `[ "$1$2" = -A-wwE ] && rm ${flag}`,
      throughout: `[ -e ${flag} ]`,
      "whole listings": `[ "$1" = -A ] && [ -e ${flag} ]`,
    }[failing];
    await scheduler.worker("w1", {
      devices,
      env: shimmedPs(scheduler.root, condition),
    });
    if (
      !(await didHappen(() => log().includes("worker: abandoned 1-1"), 30_000))
    )
      throw new Error(`the worker never abandoned the job: ${log()}`);
    if (failing.startsWith("once") && existsSync(flag))
      throw new Error("no process listing failed");
    const isStrayAlive = stillRunning(members).includes(stray);
    const isLauncherAlive = stillRunning(members).includes(launch.pid);
    const isHeld = !(await didHappen(hasRetried, 10_000));
    if (!isHeld && !plant.includes("failed-ps-as-gone"))
      await reached(hasReported, 10_000, run.output);
    const hasLauncherEnded = !stillRunning(members).includes(launch.pid);
    rmSync(flag, { force: true });
    if (plant.includes("immune"))
      for (const pid of stillRunning(members)) process.kill(pid, "SIGKILL");
    const isFreed =
      (await didHappen(hasReported, 30_000)) &&
      stillRunning(members).length === 0;
    return {
      isStrayAlive,
      strayAtRetry: strayAtRetry(),
      isLauncherAlive,
      hasLauncherEnded,
      isHeld,
      isFreed,
      log: log(),
    };
  } finally {
    for (const pid of stillRunning(members)) process.kill(pid, "SIGKILL");
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}
