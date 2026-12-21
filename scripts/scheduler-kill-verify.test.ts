import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

type Launch = "group" | "systemd" | "ssh";

function launchedBy(launch: Launch): {
  supervisor: "group" | "systemd";
  jobSsh?: string;
} {
  if (launch === "ssh") return { supervisor: "group", jobSsh: JOB_KEY };
  return { supervisor: launch };
}

async function interruptedLaunch(
  fault: "die-unrecorded" | "die-recorded",
  plant: string,
  launch: Launch,
): Promise<{
  hasDied: boolean;
  exit: number | null;
  output: string;
  attempts: string;
}> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const first = await scheduler.worker("w1", {
    ...launchedBy(launch),
    env: { NATIVIUM_SCHEDULER_PLANT: `${fault},${plant}` },
  });
  const file = path.join(scheduler.root, "attempts");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo start >> ${file}; sleep 12; echo end >> ${file}`,
  ]);
  const hasDied = await didHappen(() => !isAlive(first.pid ?? 0), 30_000);
  if (fault === "die-recorded")
    await reached(
      () => existsSync(file) && readFileSync(file, "utf8").includes("start"),
      5000,
      run.output,
    );
  await scheduler.worker("w1", launchedBy(launch));
  const exit = await within(run, 90_000);
  await mayRunOut(
    "kept arms: a second attempt must not start its command beside the first",
    didHappen(() => readFileSync(file, "utf8").split("start").length > 2, 1000),
  );
  scheduler.stop();
  return {
    hasDied,
    exit,
    output: run.output(),
    attempts: readFileSync(file, "utf8").trim().replaceAll("\n", " "),
  };
}

async function unrecordedLauncher(
  plant: string,
  launch: Launch,
  isMisnamed = false,
): Promise<{ hasEnded: boolean; hasRun: boolean }> {
  const scheduler = await cluster(plant, {
    scale: launch === "ssh" ? 0.1 : undefined,
  });
  const file = path.join(scheduler.root, "ran");
  await scheduler.worker("w1", launchedBy(launch));
  const run = scheduler.run(["--", "sh", "-c", `echo ran > ${file}; sleep 60`]);
  const log = (): RegExpExecArray | null =>
    /launched 1-1 unrecorded \((\d+), ([^)]+)\)/.exec(
      readFileSync(path.join(scheduler.root, "w1.log"), "utf8"),
    );
  await reached(
    () => log() != null,
    20_000,
    () => readFileSync(path.join(scheduler.root, "w1.log"), "utf8"),
  );
  const [, pid = "0", unit = ""] = log() ?? [];
  if (unit === "" || (launch !== "systemd" && pid === "0"))
    throw new Error(`the launch by ${launch} gave no process`);
  if (isMisnamed) {
    const record = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    writeFileSync(
      `${record}.new`,
      JSON.stringify({ pid: 1, leader: null, unit: "nativium-job-other" }),
    );
    renameSync(`${record}.new`, record);
  }
  const isUp = (): boolean =>
    launch !== "systemd"
      ? isAlive(Number(pid))
      : spawnSync("systemctl", ["--user", "is-active", "--quiet", unit])
          .status === 0;
  const hasEnded = await didHappen(
    () => !isUp(),
    isMisnamed ? 10_000 : launch === "ssh" ? 45_000 : 25_000,
  );
  if (launch !== "systemd" && !hasEnded) process.kill(-Number(pid), "SIGKILL");
  else if (!hasEnded)
    spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit]);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { hasEnded, hasRun: existsSync(file) };
}

async function lateLogin(
  plant: string,
  login: "stand-in" | "ssh",
): Promise<{ exit: number | null; output: string; hasRun: boolean }> {
  const scheduler = await cluster(
    ["late-login", login === "ssh" ? "" : "local-login", plant]
      .filter(Boolean)
      .join(","),
  );
  const file = path.join(scheduler.root, "ran");
  await scheduler.worker("w1", { jobSsh: JOB_KEY });
  const run = scheduler.run(["--", "sh", "-c", `echo ran > ${file}`]);
  const exit = await within(run, 30_000);
  await mayRunOut(
    "kept arm: the late login must not run the job's command",
    didHappen(() => existsSync(file), 2000),
  );
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output(), hasRun: existsSync(file) };
}

if (process.platform === "linux")
  process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.() ?? 0}`;

const available = {
  group: true,
  "stand-in": true,
  systemd:
    process.platform === "linux" &&
    spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
      0,
  ssh: hasJobKey,
};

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
  for (const launch of ["group", "systemd", "ssh"] as const) {
    it.runIf(available[launch])(
      `never start the command of a job whose worker died between launching it and recording it, so its retry runs alone launched by ${launch}, and the control that starts a command before its record runs both attempts at once`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, planted] = await Promise.all([
          interruptedLaunch("die-unrecorded", "", launch),
          interruptedLaunch("die-unrecorded", "launch-before-record", launch),
        ]);
        expect([kept.hasDied, planted.hasDied]).toEqual([true, true]);
        expect(kept.output).toContain("attempt 2");
        expect(kept.exit, kept.output).toBe(0);
        expect(kept.attempts).toBe("start end");
        expect(planted.attempts).toMatch(/^start start/);
      },
    );

    it.runIf(available[launch])(
      `adopts a job whose worker died after recording it and before the coordinator heard of it, so the first attempt runs to its end and no second one starts, and the controls that ignore the record or give it up as lost each run a second attempt, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, ignored, lost] = await Promise.all([
          interruptedLaunch("die-recorded", "", launch),
          interruptedLaunch("die-recorded", "no-adoption", launch),
          interruptedLaunch("die-recorded", "recorded-as-lost", launch),
        ]);
        expect([kept, ignored, lost].map(({ hasDied }) => hasDied)).toEqual([
          true,
          true,
          true,
        ]);
        expect(kept.exit, kept.output).toBe(0);
        expect(kept.output).not.toContain("attempt 2");
        expect(kept.attempts).toBe("start end");
        for (const planted of [ignored, lost]) {
          expect(planted.output).toContain("attempt 2");
          expect(planted.attempts).toMatch(/^start start/);
        }
      },
    );

    it.runIf(available[launch])(
      `ends a launcher whose job is never recorded without running the job's command, whether its worker died or lives on, and the control without a bound leaves it waiting on a living worker while the control that starts a command before its record runs it, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [died, lives, planted, unheld] = await Promise.all([
          unrecordedLauncher("die-unrecorded", launch),
          unrecordedLauncher("never-record", launch),
          unrecordedLauncher("never-record,unbounded-record-wait", launch),
          unrecordedLauncher("never-record,launch-before-record", launch),
        ]);
        expect(died).toEqual({ hasEnded: true, hasRun: false });
        expect(lives).toEqual({ hasEnded: true, hasRun: false });
        expect(planted).toEqual({ hasEnded: false, hasRun: false });
        expect(unheld.hasRun).toBe(true);
      },
    );

    it.runIf(available[launch])(
      `ends a launcher whose job's record names another process and unit, without running the job's command, and the control that takes any record runs it, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, planted] = await Promise.all([
          unrecordedLauncher("never-record", launch, true),
          unrecordedLauncher("never-record,any-record-starts", launch, true),
        ]);
        expect(kept).toEqual({ hasEnded: true, hasRun: false });
        expect(planted).toEqual({ hasEnded: false, hasRun: true });
      },
    );
  }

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
