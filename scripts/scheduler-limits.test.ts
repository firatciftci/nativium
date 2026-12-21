import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  committedRepo,
  CREDENTIAL,
  mayRunOut,
  reached,
  within,
} from "./scheduler-fixture.ts";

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
  await reached(
    () => holder.output().includes("started\n"),
    10_000,
    holder.output,
  );
  const waiter = scheduler.run(["--mem", "500", "--wait", "60", "--", "true"]);
  const exit = await mayRunOut(
    "the control without the wait bound waits on",
    within(waiter, 6000),
  );
  waiter.child.kill("SIGKILL");
  holder.child.kill("SIGTERM");
  await holder.done;
  scheduler.stop();
  return { exit, output: waiter.output() };
}

async function limited(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--limit",
    "20",
    "--",
    "sh",
    "-c",
    'echo started; echo step=build >> "$NATIVIUM_JOB_REPORT"; echo done=build >> "$NATIVIUM_JOB_REPORT"; echo step=hung >> "$NATIVIUM_JOB_REPORT"; sleep 30',
  ]);
  const exit = await mayRunOut(
    "the control without the run limit runs on",
    within(run, 5000),
  );
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function plannedGates(
  plant: string,
): Promise<Array<{ exit: number | null; output: string }>> {
  const scheduler = await cluster(plant, { scale: 0.01 });
  await scheduler.worker("w1");
  const gate = (plan: number, sleep: number) =>
    scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "100",
        "--label",
        `planned ${plan}`,
        "--",
        "sh",
        "-c",
        `printf 'workers=4\nplan=[${plan}]\n' >> "$NATIVIUM_JOB_REPORT"; sleep ${sleep}; echo finished`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
  const runs = [gate(1_300_000, 9.5), gate(10_000, 1)];
  const exits = await Promise.all(runs.map(async (run) => within(run, 30_000)));
  scheduler.stop();
  return runs.map((run, index) => ({
    exit: exits[index] ?? null,
    output: run.output(),
  }));
}

async function stoppedCpu(plant: string): Promise<number | null> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const burned = path.join(scheduler.root, `burned-${attempt}`);
    const run = scheduler.run([
      "--class",
      "background",
      "--limit",
      "40",
      "--",
      process.execPath,
      "-e",
      `for (let marked = false; ; ) { const { user, system } = process.cpuUsage(); if (!marked && user + system >= 1.1e6) { require("node:fs").writeFileSync(${JSON.stringify(burned)}, ""); marked = true; } }`,
    ]);
    await run.done;
    if (existsSync(burned)) {
      scheduler.stop();
      const cpu = /, (\d+) CPU seconds/.exec(run.output())?.[1];
      return cpu == null ? null : Number(cpu);
    }
  }
  throw new Error(
    "no job burned 1.1 CPU seconds before its run limit in 5 runs",
  );
}

async function coldRuns(
  plant: string,
): Promise<{ ends: Array<string>; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const ends: Array<string> = [];
  const outputs: Array<string> = [];
  for (let round = 0; round < 2; round++) {
    const run = scheduler.run(
      ["--here", "--limit", "20", "--", "sh", "-c", "sleep 2; echo built"],
      { CWD: repo },
    );
    const exit = await within(run, 30_000);
    const output = run.output();
    const end = /timed out after 20 s, the run limit|^built$/m.exec(
      output,
    )?.[0];
    ends.push(`${exit} ${end ?? "neither built nor timed out"}`);
    outputs.push(output);
  }
  scheduler.stop();
  return { ends, output: outputs.join("\n") };
}

async function coldLimitSeen(plant: string): Promise<number | null> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const run = scheduler.run(
    ["--here", "--limit", "20", "--", "sh", "-c", "echo started; sleep 30"],
    { CWD: repo },
  );
  await reached(() => run.output().includes("started\n"), 15_000, run.output);
  const limitNow = async (): Promise<number | null> => {
    const response = await fetch(
      `${scheduler.env.NATIVIUM_SCHEDULER_URL}/status`,
      {
        headers: {
          authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
        },
      },
    );
    const { jobs } = (await response.json()) as {
      jobs: Array<{ state: string; limit: number }>;
    };
    return jobs.find(({ state }) => state === "running")?.limit ?? null;
  };
  const deadline = Date.now() + 15_000;
  let seen = await limitNow();
  while ((seen == null || seen === 20) && Date.now() < deadline) {
    await delay(200);
    seen = await limitNow();
  }
  run.child.kill("SIGTERM");
  scheduler.stop();
  return seen;
}

async function throughDrain(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const drain = async (isDraining: boolean): Promise<void> => {
    await fetch(`${scheduler.env.NATIVIUM_SCHEDULER_URL}/drain`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
      },
      body: JSON.stringify({ drain: isDraining, pid: process.pid }),
    });
  };
  await drain(true);
  const run = scheduler.run(["--wait", "60", "--", "echo", "ran"]);
  await delay(6000);
  await drain(false);
  const exit = await within(run, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

describe("the scheduler", () => {
  it("samples a stopped job's CPU once more as it stops it, so a job that burns CPU up to its run limit records what it used even with no periodic sample, and the control that stops it unsampled records none", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stoppedCpu("no-periodic-sample"),
      stoppedCpu("no-periodic-sample,stop-unsampled"),
    ]);
    expect(kept).toBeGreaterThanOrEqual(1);
    expect(planted).toBe(0);
  });

  it("raises a gate job's run limit once, when its plan appears, to 1.5 times the planned makespan past its steps, never below the class's limit and at most 1800 s, so a part planned for 1300 s runs past 900 s while a warm plan keeps the class's limit, and the control that keeps the class's limit stops the long part", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      plannedGates(""),
      plannedGates("gate-limit-default"),
    ]);
    const [long, warm] = kept;
    expect(long?.exit, long?.output).toBe(0);
    expect(long?.output).toMatch(
      /planned 1300 s of tests after \d+ s of steps, so its run limit rises from 900 s to 1800 s/,
    );
    expect(long?.output).toMatch(/^finished$/m);
    expect(warm?.exit, warm?.output).toBe(0);
    expect(warm?.output).not.toContain("run limit rises");
    expect(planted[0]?.exit).toBe(75);
    expect(planted[0]?.output).toContain("timed out after 900 s");
    expect(planted[1]?.exit).toBe(0);
  }, 60_000);

  it("ends a wait past its bound as an infrastructure failure that names what holds the host when no reservation extends it, and the control without the bound waits on", async ({
    expect,
  }) => {
    const kept = await boundedWait("reserved-expires");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /waited 60 s without starting: w1-host: 500 MB doesn't fit beside 800 of 1000 MB held by job \d+ \(fast holder, running/,
    );
    expect(kept.output).toMatch(
      /scheduler: waiting \d+ s: w1-host: 500 MB doesn't fit/,
    );
    const planted = await boundedWait("reserved-expires,wait-bound");
    expect(planted.output).toMatch(
      /scheduler: waiting \d+ s: w1-host: 500 MB doesn't fit/,
    );
    expect(planted.exit, planted.output).toBeNull();
  });

  it("stops a job past its run limit as an infrastructure failure naming the job, its host, the limit it asked for below its class's, and the step it reported running, and the controls without the limit, with exit 124, without steps, and naming the class's limit each show their fault", async ({
    expect,
  }) => {
    const [kept, unlimited, timedOut, stepless, classNamed] = await Promise.all(
      [
        limited(""),
        limited("run-limit"),
        limited("limit-exit"),
        limited("no-step"),
        limited("class-limit-name"),
      ],
    );
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /scheduler: job \d+ on w1-host timed out after 20 s, the run limit it asked for \(the fast class's default is 1800 s\), in hung; stopping it as an infrastructure failure/,
    );
    expect(classNamed.output).toContain(
      "timed out after 20 s, the fast class's run limit, in hung",
    );
    expect(unlimited.output).toMatch(/^started$/m);
    expect(unlimited.exit, unlimited.output).toBeNull();
    expect(timedOut.exit, timedOut.output).toBe(124);
    expect(stepless.output).toContain("in no step it reported");
  });

  it("gives a run in a checkout with no build stamp a cold run limit once, then the class's limit, and the control without the cold limit stops the cold run", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      coldRuns(""),
      coldRuns("no-cold-limit"),
    ]);
    const stopped = "75 timed out after 20 s, the run limit";
    expect(kept.ends, kept.output).toEqual(["0 built", stopped]);
    expect(planted.ends[0], planted.output).toBe(stopped);
  });

  it("counts time a deploy's drain holds admission toward a queued job's wait, so a job queued through a drain longer than its wait ends at that wait naming the drain, and the control that doesn't count it runs the job once the drain ends", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      throughDrain(""),
      throughDrain("drain-extends-wait"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain(
      "waited 60 s without starting: the scheduler is draining for a deploy",
    );
    expect(planted.exit, planted.output).toBe(0);
    expect(planted.output).toContain("ran\n");
  });

  it("reports a cold run's longer limit to the coordinator, so a deploy's drain waits on the limit the worker enforces, and the control that keeps the requested limit shows the class's", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      coldLimitSeen(""),
      coldLimitSeen("unreported-limit"),
    ]);
    expect(kept).toBe(1800);
    expect(planted).toBe(20);
  });
});
