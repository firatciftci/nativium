import { spawn, spawnSync } from "node:child_process";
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
import { describe, it, onTestFinished } from "vitest";
import {
  cluster as bareCluster,
  didHappen,
  here,
  isAlive,
  killAll,
  marked,
  marker,
  mayRunOut,
  nested,
  pids,
  reached,
  recorded,
  within,
} from "./scheduler-fixture.ts";

const HELD_CLUSTER = "holds a private cluster open";

function runningIn(root: string): Array<number> {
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

async function endAll(root: string): Promise<void> {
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

async function cluster(
  ...options: Parameters<typeof bareCluster>
): Promise<Awaited<ReturnType<typeof bareCluster>>> {
  const scheduler = await bareCluster(...options);
  onTestFinished(async () => {
    scheduler.stop();
    await endAll(scheduler.root);
  }, 30_000);
  return scheduler;
}

function detached(
  command: Array<string>,
  file: string,
  { after = "", argv0 = command[0] ?? "" } = {},
): string {
  const [program = "", ...args] = command;
  return String.raw`const child = require("node:child_process").spawn(${JSON.stringify(program)}, ${JSON.stringify(args)}, { detached: true, stdio: "ignore", argv0: ${JSON.stringify(argv0)} }); require("node:fs").appendFileSync(${JSON.stringify(file)}, child.pid + "\n"); child.unref(); ${after}`;
}

async function leftover(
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

function afterRemembered(pid: string, then: string): string {
  return `{ const poll = setInterval(() => { try { const { readFileSync } = require("node:fs"); if (!JSON.parse(readFileSync(require("node:path").join(process.env.NATIVIUM_JOB_REPORT, "..", "family"), "utf8")).some((member) => member.pid === ${pid})) return; clearInterval(poll); ${then} } catch {} }, 50); }`;
}

const TRAPPED = [
  "/bin/sh",
  "-c",
  'trap "" TERM; while :; do /bin/sleep 1; done',
];

async function leftByStop(): Promise<Array<number>> {
  const scheduler = await cluster("unbound,no-orphan-watch");
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  scheduler.run([
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  await rememberedStray(scheduler.root, file);
  scheduler.stop();
  await delay(2000);
  const left = runningIn(scheduler.root);
  await endAll(scheduler.root);
  return [left.length, runningIn(scheduler.root).length];
}

async function canceled(plant: string): Promise<number> {
  const { left } = await leftover(
    plant,
    1,
    (file) => [
      process.execPath,
      "-e",
      detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
    ],
    { isCanceled: true },
  );
  return left;
}

async function parentKilled(plant: string): Promise<number> {
  const { left } = await leftover(plant, 1, (file) => [
    "/bin/sh",
    "-c",
    `"$0" -e "$1" & until grep -q ":$(cat ${file} 2>/dev/null)," "\${NATIVIUM_JOB_REPORT%/*}/family"; do sleep 0.1; done 2>/dev/null; kill -9 $!; wait $!; exit 137`,
    process.execPath,
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  return left;
}

async function launcherKilled(plant: string): Promise<number> {
  const { left } = await leftover(
    plant,
    2,
    (file) => [
      process.execPath,
      "-e",
      String.raw`require("node:fs").appendFileSync(${JSON.stringify(file)}, process.pid + "\n"); ${detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" })}`,
    ],
    {
      stop: (root) => {
        const { pid } = JSON.parse(
          readFileSync(
            path.join(root, "w1", "jobs", "1-1", "launch.json"),
            "utf8",
          ),
        ) as { pid: number };
        process.kill(pid, "SIGKILL");
      },
    },
  );
  return left;
}

async function unseenParent(plant: string): Promise<number> {
  const { left } = await leftover(`no-periodic-sample,${plant}`, 1, (file) => [
    process.execPath,
    "-e",
    detached(
      [
        process.execPath,
        "-e",
        detached([process.execPath, "-e", "setInterval(() => {}, 1000)"], file),
      ],
      "/dev/null",
      { after: "setTimeout(() => {}, 3000);" },
    ),
  ]);
  return left;
}

async function orphanedBetweenSamples(plant: string): Promise<number> {
  const { left } = await leftover(plant, 1, (file) => [
    process.execPath,
    "-e",
    afterRemembered(
      "process.pid",
      detached(["/bin/sleep", "60"], file, { after: "process.exit(0);" }),
    ),
  ]);
  return left;
}

type Remembered = Array<{ pid: number; start: string }>;

function familyIn(root: string, key = "1-1"): Remembered {
  const file = path.join(root, "w1", "jobs", key, "family");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Remembered)
    : [];
}

async function graceGiven(
  plant: string,
): Promise<{ left: number; isCleaned: boolean }> {
  const { left, root } = await leftover(
    plant,
    2,
    (file) => {
      const suite = (work: string): Array<string> => [
        process.execPath,
        "-e",
        `process.on("SIGTERM", () => { ${work} }); setInterval(() => {}, 1000);`,
      ];
      const cleaned = JSON.stringify(path.join(path.dirname(file), "cleaned"));
      return [
        process.execPath,
        "-e",
        `{ ${detached(suite(`setTimeout(() => { require("node:fs").writeFileSync(${cleaned}, ""); process.exit(0); }, 1500);`), file)} } { ${detached(suite(""), file)} } setInterval(() => {}, 1000);`,
      ];
    },
    { isCanceled: true, scale: 0.25 },
  );
  return { left, isCleaned: existsSync(path.join(root, "cleaned")) };
}

async function loggedEscape(plant: string): Promise<string> {
  const { log } = await leftover(plant, 1, (file) => [
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setTimeout(() => {}, 1500);" }),
  ]);
  return log;
}

async function sharedDaemon(plant: string): Promise<number> {
  const { left } = await leftover(plant, 1, (file) => [
    process.execPath,
    "-e",
    detached(
      [
        process.execPath,
        "-e",
        "setInterval(() => {}, 1000)",
        "fork-server",
        "server",
      ],
      file,
      { argv0: "adb", after: "setTimeout(() => {}, 1500);" },
    ),
  ]);
  return left;
}

async function reusedPid(plant: string): Promise<NodeJS.Signals | null> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  const family = path.join(scheduler.root, "w1", "jobs", "1-1", "family");
  const members = (): Remembered => familyIn(scheduler.root);
  await rememberedStray(scheduler.root, file);
  await delay(1100);
  const stranger = spawn("/bin/sleep", ["200"], {
    detached: true,
    stdio: "ignore",
  });
  try {
    worker.kill("SIGKILL");
    const [escaped = 0] = pids(file);
    const text = JSON.stringify(
      members().map((member) =>
        member.pid === escaped ? { ...member, pid: stranger.pid ?? 0 } : member,
      ),
    );
    process.kill(-escaped, "SIGKILL");
    writeFileSync(family, text);
    await scheduler.worker("w1");
    run.child.kill("SIGTERM");
    await recorded(scheduler, run);
    await delay(500);
    return stranger.signalCode;
  } finally {
    stranger.kill("SIGKILL");
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function reusedLauncher(
  plant: string,
): Promise<{ signal: NodeJS.Signals | null; children: number; log: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await reached(() => run.output().includes("started\n"), 30_000, run.output);
  await delay(1100);
  const stranger = spawn(
    process.execPath,
    [
      "-e",
      detached(["/bin/sleep", "200"], file, {
        after: "setInterval(() => {}, 1000);",
      }),
    ],
    { detached: true, stdio: "ignore" },
  );
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    await reached(() => pids(file).length === 1, 30_000, run.output);
    worker.kill("SIGKILL");
    const job = path.join(scheduler.root, "w1", "jobs", "1-1");
    const record = path.join(job, "launch.json");
    const launch = JSON.parse(readFileSync(record, "utf8")) as { pid: number };
    process.kill(-launch.pid, "SIGKILL");
    rmSync(path.join(job, "family"), { force: true });
    writeFileSync(path.join(job, "local.json"), "{");
    writeFileSync(
      record,
      JSON.stringify({ ...launch, pid: stranger.pid, leader: null }),
    );
    await scheduler.worker("w1");
    await reached(() => log().includes("worker: abandoned 1-1"), 30_000, log);
    await delay(1000);
    const children = pids(file).filter((pid) => isAlive(pid)).length;
    return { signal: stranger.signalCode, children, log: log() };
  } finally {
    stranger.kill("SIGKILL");
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

function shimmedPs(root: string, condition: string): { PATH: string } {
  const shims = path.join(root, "shims");
  mkdirSync(shims);
  writeFileSync(
    path.join(shims, "ps"),
    `#!/bin/sh\n${condition} 2>/dev/null && kill -9 $$\nexec /bin/ps "$@"\n`,
    { mode: 0o755 },
  );
  return { PATH: `${shims}:${process.env.PATH ?? ""}` };
}

async function rememberedStray(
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

async function survivor(
  plant: string,
): Promise<{
  exit: number | null;
  output: string;
  isHeld: boolean;
  isFreed: boolean;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { devices: "sn-android=android:1" });
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--device",
    "sn-android",
    "--mem",
    "500",
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: afterRemembered("child.pid", "") }),
  ]);
  const next = path.join(scheduler.root, "next");
  try {
    const exit = await within(run, 60_000);
    const strays = pids(file);
    const waiter = scheduler.run([
      "--device",
      "sn-android",
      "--",
      "sh",
      "-c",
      `touch ${next}`,
    ]);
    await mayRunOut(
      "kept arm: the next job must not start while the device is held",
      didHappen(() => existsSync(next), 6000),
    );
    const isHeld = !existsSync(next) && strays.some((pid) => isAlive(pid));
    killAll(file);
    const isFreed = await didHappen(() => existsSync(next), 20_000);
    waiter.child.kill("SIGKILL");
    return { exit, output: run.output(), isHeld, isFreed };
  } finally {
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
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

async function abandoned(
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
  const run = scheduler.run([
    "--device",
    "sn-android",
    "--mem",
    "500",
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  const [stray = 0] = await rememberedStray(scheduler.root, file);
  const members = familyIn(scheduler.root);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const hasRetried = (): boolean =>
    run.output().includes("started on w1-host (attempt 2, ");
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
    const hasLauncherEnded = !stillRunning(members).includes(launch.pid);
    rmSync(flag, { force: true });
    if (plant.includes("immune"))
      for (const pid of stillRunning(members)) process.kill(pid, "SIGKILL");
    const isFreed =
      (await didHappen(hasRetried, 30_000)) &&
      stillRunning(members).length === 0;
    return {
      isStrayAlive,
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

async function isNeighborSpared(plant: string): Promise<boolean> {
  const scheduler = await cluster(`immune,${plant}`, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const other = path.join(scheduler.root, "other");
  const job = scheduler.run([
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  await rememberedStray(scheduler.root, file);
  const neighbor = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${other}; exec sleep 90`,
  ]);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    if (!(await didHappen(() => pids(other).length === 1, 30_000)))
      throw new Error(`the other job never started: ${neighbor.output()}`);
    worker.kill("SIGKILL");
    const local = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
    await delay(2000);
    await scheduler.worker("w1");
    if (
      !(await didHappen(() => log().includes("worker: abandoned 1-1"), 30_000))
    )
      throw new Error(`the worker never abandoned the job: ${log()}`);
    await delay(2000);
    return pids(other).every((pid) => isAlive(pid));
  } finally {
    for (const started of [file, other]) killAll(started);
    for (const { child } of [job, neighbor]) child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function hungListing(
  plant: string,
): Promise<{
  hasLostLease: boolean;
  exit: number | null;
  areHeld: boolean;
  output: string;
}> {
  const scheduler = await cluster(plant, { scale: 0.3 });
  const devices = "sn-ios=ios:1,sn-android=android:1";
  const worker = await scheduler.worker("w1", { devices });
  const files = ["ios", "android"].map((name) =>
    path.join(scheduler.root, name),
  );
  const flag = path.join(scheduler.root, "hanging");
  const go = path.join(scheduler.root, "go");
  const runs: Array<ReturnType<typeof scheduler.run>> = [];
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    for (const [index, file] of files.entries()) {
      runs.push(
        scheduler.run([
          "--device",
          `sn-${path.basename(file)}`,
          "--",
          process.execPath,
          "-e",
          detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
        ]),
      );
      await rememberedStray(scheduler.root, file, `${index + 1}-1`);
    }
    const healthy = scheduler.run([
      "--",
      "sh",
      "-c",
      `echo started; until [ -e ${go} ]; do sleep 0.2; done; echo finished`,
    ]);
    runs.push(healthy);
    if (
      !(await didHappen(() => healthy.output().includes("started\n"), 30_000))
    )
      throw new Error(`the healthy job never started: ${healthy.output()}`);
    worker.kill("SIGKILL");
    for (const key of ["1-1", "2-1"]) {
      const local = path.join(scheduler.root, "w1", "jobs", key, "local.json");
      writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
    }
    writeFileSync(flag, "");
    await scheduler.worker("w1", {
      devices,
      connectWithin: 0,
      env: shimmedPs(
        scheduler.root,
        `while [ -e ${flag} ]; do sleep 0.1; done; false`,
      ),
    });
    const isLapsed = (): boolean =>
      healthy.output().includes("the worker's lease expired");
    const areAbandoned = (): boolean =>
      ["1-1", "2-1"].every((key) => log().includes(`worker: abandoned ${key}`));
    const settled = reached(() => isLapsed() || areAbandoned(), 70_000, log);
    await (plant === "unbounded-ps"
      ? mayRunOut(
          "unbounded-ps control: its restarted worker hangs in its first listing",
          settled,
        )
      : settled);
    const isConnected = (): boolean =>
      log().split("worker: connected to").length > 2;
    const areHeld =
      !isLapsed() &&
      (await didHappen(isConnected, 20_000)) &&
      !(await didHappen(
        () => files.some((file) => pids(file).length > 1),
        5000,
      ));
    rmSync(flag);
    writeFileSync(go, "");
    const exit = await mayRunOut(
      "unbounded-ps control: its healthy job lost its lease, so the retry waits out the fence",
      within(healthy, 30_000),
    );
    if (!(await didHappen(isConnected, 40_000)))
      throw new Error(`the restarted worker never connected: ${log()}`);
    return {
      hasLostLease: isLapsed(),
      exit,
      areHeld,
      output: `${healthy.output()}\n${log()}`,
    };
  } finally {
    rmSync(flag, { force: true });
    for (const file of files) killAll(file);
    for (const { child } of runs) child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function failedListing(
  plant: string,
  {
    failing,
    sleep,
  }: { failing: "once" | "launcher" | "environment" | "all"; sleep: number },
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const flag = path.join(scheduler.root, "failing");
  const condition = {
    once: `[ "$2" = lstart= ] && rm ${flag}`,
    launcher: `[ "$2" = lstart= ] && [ -e ${flag} ]`,
    environment: `[ "$2" = -wwE ] && [ -e ${flag} ]`,
    all: `[ -e ${flag} ]`,
  }[failing];
  await scheduler.worker("w1", { env: shimmedPs(scheduler.root, condition) });
  const run = scheduler.run(["--", "sh", "-c", `echo started; sleep ${sleep}`]);
  await reached(() => run.output().includes("started\n"), 20_000, run.output);
  writeFileSync(flag, "");
  const exit = await mayRunOut(
    "unbounded-listing control: nothing ends the job",
    within(run, 30_000),
  );
  if (failing === "once" && existsSync(flag))
    throw new Error("the worker never listed the launcher");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function stuckLauncher(
  plant: string,
): Promise<{ isOver: boolean; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await reached(() => run.output().includes("started\n"), 20_000, run.output);
  const { pid } = JSON.parse(
    readFileSync(
      path.join(scheduler.root, "w1", "jobs", "1-1", "launch.json"),
      "utf8",
    ),
  ) as { pid: number };
  process.kill(pid, "SIGSTOP");
  try {
    run.child.kill("SIGTERM");
    const log = (): string =>
      readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
    const isOver = await didHappen(
      () =>
        log().includes("still there 30 s after SIGKILL") &&
        !/^job 1 (?:running|stopping) /m.test(scheduler.status()),
      15_000,
    );
    return { isOver, output: log() };
  } finally {
    process.kill(-pid, "SIGKILL");
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function clusterPastLimit(
  plant: string,
): Promise<{ left: Array<string>; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = `held-${path.basename(scheduler.root)}`;
  const held = scheduler.run([
    "--limit",
    "1200",
    "--",
    "sh",
    "-c",
    `cd "$1" && NATIVIUM_SCHEDULER_TEST_RUN=${run} NATIVIUM_SCHEDULER_TEST_NESTED=1 NATIVIUM_SCHEDULER_PLANT= exec "$0" node_modules/vitest/vitest.mjs run "$2" -t "$3"`,
    process.execPath,
    path.join(here, "..", ".."),
    import.meta.filename,
    HELD_CLUSTER,
  ]);
  try {
    const hasStarted = await didHappen(
      () =>
        marked(run).some(({ command }) =>
          command.startsWith("sh -c sleep 100"),
        ),
      58_000,
    );
    if (!hasStarted)
      throw new Error(
        `the private cluster never ran its job: ${held.output()}`,
      );
    await within(held, 60_000);
    return {
      left: marked(run).map(({ command }) => command),
      output: held.output(),
    };
  } finally {
    for (const { pid } of marked(run)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    held.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe.skipIf(nested != null)(
  "a Mac job's processes that left its group",
  () => {
    it("are gone before a canceled job is reported over, one that ignores SIGTERM included, and the control that signals only the job's group leaves it running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        canceled(""),
        canceled("own-group"),
      ]);
      expect(kept).toBe(0);
      expect(planted).toBe(1);
    });

    it("are gone before a job is reported over whose own process was killed outright, and the control that signals only the job's group leaves one running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        parentKilled(""),
        parentKilled("own-group"),
      ]);
      expect(kept).toBe(0);
      expect(planted).toBe(1);
    });

    it("are gone with the rest of its group before a job is reported over whose launcher was killed outright, and the control that signals only a group whose leader lives leaves both running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        launcherKilled(""),
        launcherKilled("own-group"),
      ]);
      expect(kept).toBe(0);
      expect(planted).toBe(2);
    });

    it("are found by the job's folder in their environment when no sample saw the parent that started them, and the control that doesn't read it leaves one running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        unseenParent(""),
        unseenParent("unmarked"),
      ]);
      expect(kept).toBe(0);
      expect(planted).toBe(1);
    });

    it("are found by the parent the kernel recorded when they lose it between two samples, and the control that doesn't read it leaves one running", async ({
      expect,
    }) => {
      const [kept, planted, again] = await Promise.all([
        orphanedBetweenSamples(""),
        orphanedBetweenSamples("origin-blind"),
        orphanedBetweenSamples("origin-blind"),
      ]);
      expect(kept).toBe(0);
      expect(Math.max(planted, again)).toBe(1);
    });

    it("get the stop grace to clean up and end with it, and the controls that kill at once or signal only the job's group cut the cleanup short or leave one running", async ({
      expect,
    }) => {
      const [kept, impatient, planted] = await Promise.all([
        graceGiven(""),
        graceGiven("no-stop-grace"),
        graceGiven("own-group"),
      ]);
      expect(kept).toEqual({ left: 0, isCleaned: true });
      expect(impatient.isCleaned).toBe(false);
      expect(planted.left).toBeGreaterThan(0);
    });

    it("are all ended after the test that started them, found by the folder they run in, and the control that only stops the cluster leaves them running", async ({
      expect,
    }) => {
      const [stopped, ended] = await leftByStop();
      expect(stopped).toBeGreaterThan(2);
      expect(ended).toBe(0);
    });

    it("are named by their program's path, without its arguments, in the worker's log when it ends them outside the job's process group, so a helper that other jobs share shows itself there, and the control ends them silently", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        loggedEscape(""),
        loggedEscape("unnamed-escape"),
      ]);
      const named =
        /worker: sent SIGKILL to \d+ \(\/bin\/sh\), which job 1-1 started outside its process group/;
      expect(kept.match(new RegExp(named, "g"))).toHaveLength(1);
      expect(planted).not.toMatch(named);
    });

    it("spare a daemon that other jobs share, adb's server, and the control without the list kills it", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        sharedDaemon(""),
        sharedDaemon("reap-shared"),
      ]);
      expect(kept).toBe(1);
      expect(planted).toBe(0);
    });

    it("spare a stranger that now holds a remembered pid, since its start time differs, and the control that matches the pid alone kills it", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        reusedPid(""),
        reusedPid("reused-pid"),
      ]);
      expect(kept).toBeNull();
      expect(planted).not.toBeNull();
    });

    it("spare a stranger that now holds the launcher's pid, and what it started, when no start time and no process of the job was ever saved, since it started later than the job, and the control that takes the pid alone for the launcher kills both", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        reusedLauncher(""),
        reusedLauncher("launcher-by-pid"),
      ]);
      expect(kept.signal, kept.log).toBeNull();
      expect(kept.children, kept.log).toBe(1);
      expect(planted.signal, planted.log).toBe("SIGKILL");
      expect(planted.children, planted.log).toBe(0);
    });

    it("are named in the job's log when they outlive SIGKILL, which ends the wait, fails the job as infrastructure though its command exited 0, and holds its slot, memory, and device until they end, and the control passes the job and hands the device to the next one", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        survivor("immune"),
        survivor("immune,free-held,held-pass"),
      ]);
      expect(kept.output).toMatch(
        /infrastructure failure: job 1 left .* \(\/bin\/sh -c trap .*\) on w1-host, still there 30 s after SIGKILL; its slot, its 500 MB, and sn-android stay held until ps shows they are gone/,
      );
      expect(kept.exit, kept.output).toBe(75);
      expect(planted.exit, planted.output).toBe(0);
      expect(kept.isHeld, kept.output).toBe(true);
      expect(kept.isFreed).toBe(true);
      expect(planted.isHeld).toBe(false);
    });

    it("are gone before a job is retried whose folder a restarted worker gives up on, though its first process listing fails, and the control that lists once leaves one running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        abandoned("", "once"),
        abandoned("one-abandon-listing", "once"),
      ]);
      expect(kept.isStrayAlive, kept.log).toBe(false);
      expect(planted.isStrayAlive, planted.log).toBe(true);
    });

    it("hold back the device of a job whose folder a restarted worker gives up on while they outlive SIGKILL, so its retry waits for them to end, and the control hands the device to the retry beside them", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        abandoned("immune"),
        abandoned("immune,free-held"),
      ]);
      expect(kept.log).toMatch(
        /worker: job 1 left .* \(\/bin\/sh -c trap .*\) on w1-host, still there 30 s after SIGKILL; its slot, its 500 MB, and sn-android stay held until ps shows they are gone/,
      );
      expect(kept.isStrayAlive, kept.log).toBe(true);
      expect(kept.isHeld, kept.log).toBe(true);
      expect(kept.isFreed, kept.log).toBe(true);
      expect(planted.isStrayAlive, planted.log).toBe(true);
      expect(planted.isHeld, planted.log).toBe(false);
    });

    it("hold back the device of a job whose folder a restarted worker gives up on when no process listing works, since that never shows they are gone, and the control that reads failed listings as an empty one hands the device to the retry beside them", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        abandoned("", "throughout"),
        abandoned("empty-listing-as-gone,failed-ps-as-gone", "throughout"),
      ]);
      expect(kept.log).toMatch(
        /job 1 is over on w1-host, but ps failed for 30 s, so nothing shows its processes are gone \(group \d+\); its slot, its 500 MB, and sn-android stay held until ps shows they are gone/,
      );
      expect(kept.isStrayAlive, kept.log).toBe(true);
      expect(kept.isHeld, kept.log).toBe(true);
      expect(kept.isFreed, kept.log).toBe(true);
      expect(planted.isStrayAlive, planted.log).toBe(true);
      expect(planted.isHeld, planted.log).toBe(false);
    });

    it("hold back that device while its launcher runs, though no listing ever saved what the job started or the launcher's start time, then end with it once a listing works, and the control that forgets the job hands the device to the retry beside it", async ({
      expect,
    }) => {
      const unwatched = "unbound,no-orphan-watch";
      const [kept, planted] = await Promise.all([
        abandoned(unwatched, "throughout", "family and launcher"),
        abandoned(
          `${unwatched},free-held`,
          "throughout",
          "family and launcher",
        ),
      ]);
      for (const { isLauncherAlive, log } of [kept, planted])
        expect(isLauncherAlive, log).toBe(true);
      expect(kept.isHeld, kept.log).toBe(true);
      expect(kept.isFreed, kept.log).toBe(true);
      expect(planted.isHeld, planted.log).toBe(false);
    });

    for (const { failing, plant, fault } of [
      { failing: "once", plant: "unseen-kill", fault: "kills unseen" },
      {
        failing: "once by environment",
        plant: "unsaved-as-unknown",
        fault: "looks only for saved processes",
      },
    ] as const)
      it(`are gone before that job is retried though none was ever saved and one listing fails, ${failing}, and the control that ${fault} leaves one running`, async ({
        expect,
      }) => {
        const unwatched = "unbound,no-orphan-watch";
        const [kept, planted] = await Promise.all([
          abandoned(unwatched, failing, "family and launcher"),
          abandoned(`${unwatched},${plant}`, failing, "family and launcher"),
        ]);
        expect(kept.isStrayAlive, kept.log).toBe(false);
        expect(planted.isStrayAlive, planted.log).toBe(true);
      });

    it("lose their launcher once every whole listing has failed for 30 s, while the device stays held, and the control without that bound leaves it running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        abandoned("", "whole listings"),
        abandoned("unbounded-unseen", "whole listings"),
      ]);
      for (const { isHeld, log } of [kept, planted])
        expect(isHeld, log).toBe(true);
      expect(kept.hasLauncherEnded, kept.log).toBe(true);
      expect(planted.hasLauncherEnded, planted.log).toBe(false);
    });

    it("don't cost another job its life while a restarted worker waits for them to end, and the control that says it is alive only afterward lets the other job's launcher take it for dead", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        isNeighborSpared(""),
        isNeighborSpared("pid-after-restore"),
      ]);
      expect(kept).toBe(true);
      expect(planted).toBe(false);
    });

    it("don't cost another job its worker's lease while a restarted worker gives up on two jobs and every ps hangs, both devices stay held back, and the control that lets ps hang loses the lease", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        hungListing(""),
        hungListing("unbounded-ps"),
      ]);
      expect(kept.hasLostLease, kept.output).toBe(false);
      expect(kept.exit, kept.output).toBe(0);
      expect(kept.output).not.toContain("attempt 2");
      expect(kept.areHeld, kept.output).toBe(true);
      expect(planted.hasLostLease, planted.output).toBe(true);
    }, 180_000);

    it("aren't killed because one process listing failed, which reads as unknown rather than gone, and the control that reads it as gone kills the running job", async ({
      expect,
    }) => {
      const options = { failing: "once", sleep: 10 } as const;
      const [kept, planted] = await Promise.all([
        failedListing("", options),
        failedListing("failed-ps-as-gone", options),
      ]);
      expect(kept.exit, kept.output).toBe(0);
      expect(planted.exit, planted.output).toBe(75);
    });

    it("end with it as an infrastructure failure once listing its launcher has failed for 120 s, and the control without that bound leaves the job running", async ({
      expect,
    }) => {
      const options = { failing: "launcher", sleep: 100 } as const;
      const [kept, planted] = await Promise.all([
        failedListing("", options),
        failedListing("unbounded-listing", options),
      ]);
      expect(kept.exit, kept.output).toBe(75);
      expect(kept.output).toMatch(
        /infrastructure failure: ps on w1-host couldn't list job 1's launcher for 120 s/,
      );
      expect(planted.exit, planted.output).toBeNull();
    });

    it.for(["all", "environment"] as const)(
      "fail a job that exited 0 as infrastructure when no listing after it can show they are gone, and the control that reads a failed listing as an empty one passes it, failing: %s",
      async (failing, { expect }) => {
        const options = { failing, sleep: 3 };
        const [kept, planted] = await Promise.all([
          failedListing("", options),
          failedListing("empty-listing-as-gone", options),
        ]);
        expect(kept.exit, kept.output).toBe(75);
        expect(kept.output).toContain(
          "ps failed for 30 s, so nothing shows its processes are gone",
        );
        expect(planted.exit, planted.output).toBe(0);
      },
    );

    it("end the wait of a stopped job whose launcher outlives SIGKILL and never writes an exit code, and the control without that bound waits on", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        stuckLauncher("immune"),
        stuckLauncher("immune,unbounded-stop"),
      ]);
      expect(kept.isOver, kept.output).toBe(true);
      expect(planted.isOver, planted.output).toBe(false);
    });

    it("are gone when it's stopped at its limit with a private cluster running, before it is reported over, and the control that signals only the job's group leaves the cluster running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        clusterPastLimit(""),
        clusterPastLimit("own-group"),
      ]);
      expect(kept.output).toContain("timed out after 1200 s");
      expect(kept.left).toEqual([]);
      expect(planted.left.length, planted.output).toBeGreaterThan(0);
    }, 240_000);
  },
);

it.runIf(nested != null)(
  HELD_CLUSTER,
  async () => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      'sleep 100; : "$1"',
      "sh",
      `NATIVIUM_SCHEDULER_TEST_RUN=${marker(scheduler.root)}`,
    ]);
    await within(run, 110_000);
    scheduler.stop();
  },
  150_000,
);
