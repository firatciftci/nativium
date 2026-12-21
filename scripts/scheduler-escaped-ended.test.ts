import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Remembered } from "./scheduler-escaped-fixture.ts";
import { recorded } from "./scheduler-arms-fixture.ts";
import {
  afterRemembered,
  cluster,
  detached,
  endAll,
  familyIn,
  leftover,
  rememberedStray,
  runningIn,
  TRAPPED,
} from "./scheduler-escaped-fixture.ts";
import {
  didHappen,
  isAlive,
  killAll,
  mayRunOut,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";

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
    if (strays.length !== 1)
      throw new Error(`the job never left its process: ${run.output()}`);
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

describe("a Mac job's processes that left its group", () => {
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
    expect(planted.isFreed).toBe(true);
  });
});
