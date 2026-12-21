import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { cluster, CREDENTIAL, reached, within } from "./scheduler-fixture.ts";

function lines(file: string): Array<string> {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
}

async function lentReservation(
  plant: string,
): Promise<{
  starts: Array<string>;
  gate: string;
  borrower: { exit: number | null; output: string };
  status: string;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=4000",
  });
  const ended = path.join(scheduler.root, "a-ended");
  const firstStarted = path.join(scheduler.root, "a-started");
  const starts = path.join(scheduler.root, "b-starts");
  const first = scheduler.run([
    "--mem",
    "3000",
    "--label",
    "first",
    "--",
    "sh",
    "-c",
    `touch ${firstStarted}; sleep 8; touch ${ended}`,
  ]);
  await reached(() => existsSync(firstStarted), 15_000, first.output);
  const borrower = scheduler.run([
    "--mem",
    "3000",
    "--label",
    "borrower",
    "--",
    "sh",
    "-c",
    `[ -e ${ended} ] && echo after-first >> ${starts} || echo before-first >> ${starts}; sleep 10`,
  ]);
  await reached(
    () => existsSync(starts),
    15_000,
    () => scheduler.status(),
  );
  const gateFile = path.join(scheduler.root, "gate-started");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "4000",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `[ -e ${ended} ] && echo waited > ${gateFile} || echo at-once > ${gateFile}; sleep 2`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(gate, 30_000);
  const status = scheduler.status();
  const [, borrowerExit] = await Promise.all([
    within(first, 30_000),
    within(borrower, 40_000),
  ]);
  await reached(() => existsSync(ended), 1000, first.output);
  scheduler.stop();
  return {
    starts: lines(starts),
    gate: lines(gateFile).join(""),
    borrower: { exit: borrowerExit, output: borrower.output() },
    status,
  };
}

async function preemptedTwice(
  plant: string,
): Promise<{
  starts: Array<string>;
  gate: string;
  gateOutput: string;
  victim: { exit: number | null; output: string };
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=2000,hosts=4000",
    optional: "hosts",
  });
  const starts = path.join(scheduler.root, "starts");
  const ended = path.join(scheduler.root, "ended");
  const victim = scheduler.run([
    "--class",
    "background",
    "--mem",
    "5000",
    "--label",
    "victim",
    "--",
    "sh",
    "-c",
    `echo start >> ${starts}; sleep 6; touch ${ended}`,
  ]);
  const hosts = (script: string): ReturnType<typeof scheduler.run> =>
    scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "4000",
        "--label",
        "compile-hosts ios",
        "--",
        "sh",
        "-c",
        script,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
  await reached(
    () => lines(starts).length === 1,
    15_000,
    () => scheduler.status(),
  );
  const first = hosts("sleep 1");
  await within(first, 20_000);
  await reached(
    () => lines(starts).length === 2,
    20_000,
    () => scheduler.status(),
  );
  const gateFile = path.join(scheduler.root, "gate");
  const second = hosts(
    `[ -e ${ended} ] && echo waited > ${gateFile} || echo at-once > ${gateFile}`,
  );
  await within(second, 30_000);
  const exit = await within(victim, 30_000);
  scheduler.stop();
  return {
    starts: lines(starts),
    gate: lines(gateFile).join(""),
    gateOutput: second.output(),
    victim: { exit, output: victim.output() },
  };
}

describe("the scheduler", () => {
  it("never preempts a job a second time: the next gate part waits for it to end and says so, and the control that preempts it again restarts it twice", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      preemptedTwice(""),
      preemptedTwice("repreempt"),
    ]);
    expect(kept.victim.exit, kept.victim.output).toBe(0);
    expect(kept.starts).toEqual(["start", "start"]);
    expect(kept.gate, kept.gateOutput).toBe("waited");
    expect(kept.gateOutput).toMatch(/waited for a protected job, \d+ s/);
    expect(planted.starts).toEqual(["start", "start", "start"]);
    expect(planted.gate).toBe("at-once");
  });

  it("lends the gate's idle reservation to an agent job, preempts the newest borrower when a gate part arrives so the part starts at once, requeues the borrower once without failing its client, lends to it again once the part ends, and reports the preemption; the controls that never lend, never preempt, or never lend to a preempted job again each fail", async ({
    expect,
  }) => {
    const [kept, unlent, unpreempted, relent] = await Promise.all([
      lentReservation(""),
      lentReservation("no-reserve-borrow"),
      lentReservation("no-preempt"),
      lentReservation("no-reborrow"),
    ]);
    expect(kept.starts).toEqual(["before-first", "before-first"]);
    expect(kept.gate).toBe("at-once");
    expect(kept.borrower.exit, kept.borrower.output).toBe(0);
    expect(kept.borrower.output).toMatch(
      /preempted by gate job \d+ \(fast mac\) on w1-host after \d+ s: requeued/,
    );
    expect(kept.borrower.output).toMatch(
      /preempted once by job \d+, losing \d+ s of work/,
    );
    expect(kept.status).toMatch(
      /preempted in the last 24 h: 1 agent job, losing (\d+) s of their work \(1 fast for fast mac, \1 s\)/,
    );
    expect(unlent.starts).toEqual(["after-first"]);
    expect(unpreempted.gate).toBe("waited");
    expect(relent.starts).toEqual(["before-first", "after-first"]);
  });
});
