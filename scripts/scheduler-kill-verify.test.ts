import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  hasJobKey,
  isAlive,
  JOB_KEY,
  killAll,
  mayRunOut,
  pids,
  reached,
  STOP_GRACE,
  within,
} from "./scheduler-fixture.ts";

async function lateLogin(
  plant: string,
  login: "stand-in" | "ssh",
): Promise<{
  exit: number | null;
  output: string;
  hasRun: boolean;
  record: string;
}> {
  const scheduler = await cluster(
    ["late-login", login === "ssh" ? "" : "local-login", plant]
      .filter(Boolean)
      .join(","),
  );
  const file = path.join(scheduler.root, "ran");
  const read = path.join(scheduler.root, "read");
  const shims = path.join(scheduler.root, "shims");
  mkdirSync(shims);
  writeFileSync(
    path.join(shims, "cat"),
    `#!/bin/sh\n[ "$1" = local.json ] && /bin/cat local.json > ${read}\nexec /bin/cat "$@"\n`,
    { mode: 0o755 },
  );
  await scheduler.worker("w1", {
    jobSsh: JOB_KEY,
    env: { PATH: `${shims}:${process.env.PATH ?? ""}` },
  });
  const run = scheduler.run(["--", "sh", "-c", `echo ran > ${file}`]);
  const start = path.join(scheduler.root, "w1", "jobs", "1-1", "start.sh");
  await reached(() => existsSync(start), 20_000, run.output);
  await scheduler.pause(3000);
  const exit = await within(run, 30_000);
  await mayRunOut(
    "kept arm: the late login must not run the job's command",
    didHappen(() => existsSync(file), 2000),
  );
  run.child.kill("SIGKILL");
  scheduler.stop();
  return {
    exit,
    output: run.output(),
    hasRun: existsSync(file),
    record: existsSync(read) ? readFileSync(read, "utf8") : "",
  };
}

const available = { "stand-in": true, ssh: hasJobKey };

async function recycledGroup(
  plant: string,
  isRecordOld = false,
): Promise<{ signal: string | null; log: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await reached(() => run.output().includes("started\n"), 20_000, run.output);
  await delay(1100);
  const stranger = spawn("sleep", ["200"], { detached: true, stdio: "ignore" });
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    worker.kill("SIGKILL");
    const file = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    const { leader, ...local } = JSON.parse(readFileSync(file, "utf8")) as {
      pid: number;
      leader: string;
    };
    process.kill(-local.pid, "SIGKILL");
    writeFileSync(
      file,
      JSON.stringify({
        ...local,
        pid: stranger.pid,
        ...(!isRecordOld && { leader }),
      }),
    );
    await scheduler.worker("w1");
    const hasReconnected = await didHappen(
      () => log().split("worker: connected to").length > 2,
      40_000,
    );
    if (!hasReconnected)
      throw new Error(`the restarted worker never connected: ${log()}`);
    run.child.kill("SIGTERM");
    await within(run, 20_000);
    if (!(await didHappen(() => !existsSync(path.dirname(file)), 30_000)))
      throw new Error(`the restarted worker never ended the job: ${log()}`);
    await mayRunOut(
      "kept arm: no kill may reach the stranger",
      didHappen(() => stranger.signalCode != null, 1000),
    );
    return { signal: stranger.signalCode, log: log() };
  } finally {
    stranger.kill("SIGKILL");
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function termTrapper(plant: string): Promise<Array<number>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    String.raw`sh -c "trap '' TERM; echo \$\$ > ${file}; exec sleep 60" & wait`,
  ]);
  try {
    await reached(() => pids(file).length === 1, 30_000, run.output);
    run.child.kill("SIGTERM");
    await within(run, 20_000);
    await delay(STOP_GRACE * 3 + 2000);
    return pids(file).filter((pid) => isAlive(pid));
  } finally {
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("the scheduler's kills", () => {
  for (const launch of ["stand-in", "ssh"] as const)
    it.runIf(available[launch])(
      `never start the command of a job whose login by ${launch} came through only after the worker gave up on it and recorded it without a process, since a launcher runs its command only under a record that names it, and the control that takes any record runs the command of a job already reported as failed`,
      { timeout: 120_000 },
      async ({ expect }) => {
        const [kept, planted] = await Promise.all([
          lateLogin("", launch),
          lateLogin("any-record-starts", launch),
        ]);
        expect(kept.output).toContain("didn't start the job on");
        expect(kept.exit, kept.output).not.toBe(0);
        expect(
          kept.record,
          "the late login's launcher read its job's record",
        ).toContain('"pid":0,');
        expect(kept.hasRun).toBe(false);
        expect(planted.hasRun, planted.output).toBe(true);
      },
    );

  it("spare a process that holds a job's recorded group id after the worker restarts, since every kill first checks the group leader's start time, so a job whose group ended while its worker was down reads as not running, also when its record is from before start times were saved, and the control that kills without checking kills the stranger when the job is stopped", async ({
    expect,
  }) => {
    const [kept, old, planted] = await Promise.all([
      recycledGroup(""),
      recycledGroup("", true),
      recycledGroup("unverified-kill"),
    ]);
    for (const { signal, log } of [kept, old]) {
      expect(signal, log).toBeNull();
      expect(log).toContain(
        "not running, and its group id now names another process, which it leaves alone",
      );
    }
    expect(planted.signal, planted.log).not.toBeNull();
  }, 120_000);

  it("stop a job's child that ignores SIGTERM after the stop grace, since the job's launcher outlives the SIGTERM as its group's leader, so the worker's checked SIGKILL at the grace still finds it, and the control whose launcher dies with the SIGTERM leaves the child running, as a checked kill won't signal a group whose leader is gone", async ({
    expect,
  }) => {
    const [kept, held, planted] = await Promise.all([
      termTrapper(""),
      termTrapper("own-group"),
      termTrapper("unheld-group,own-group"),
    ]);
    expect(kept).toEqual([]);
    expect(held).toEqual([]);
    expect(planted.length).toBe(1);
  }, 120_000);
});
