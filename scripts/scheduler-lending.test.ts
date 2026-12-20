import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { cluster, CREDENTIAL, didHappen, within } from "./scheduler-fixture.ts";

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
  await didHappen(() => existsSync(firstStarted), 15_000);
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
  await didHappen(() => existsSync(starts), 15_000);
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
  await within(gate.done, 30_000);
  const status = scheduler.status();
  const [, borrowerExit] = await Promise.all([
    within(first.done, 30_000),
    within(borrower.done, 40_000),
  ]);
  scheduler.stop();
  return {
    starts: lines(starts),
    gate: lines(gateFile).join(""),
    borrower: { exit: borrowerExit, output: borrower.output() },
    status,
  };
}

describe("the scheduler", () => {
  it("lends the gate's idle reservation to an agent job, preempts the newest borrower when a gate part arrives so the part starts at once, requeues the borrower once without failing its client and never lends to it again, and reports the preemption; the controls that never lend, never preempt, or lend again each fail", async ({
    expect,
  }) => {
    const [kept, unlent, unpreempted, relent] = await Promise.all([
      lentReservation(""),
      lentReservation("no-reserve-borrow"),
      lentReservation("no-preempt"),
      lentReservation("borrow-after-preempt"),
    ]);
    expect(kept.starts).toEqual(["before-first", "after-first"]);
    expect(kept.gate).toBe("at-once");
    expect(kept.borrower.exit, kept.borrower.output).toBe(0);
    expect(kept.borrower.output).toMatch(
      /preempted by gate job \d+ \(fast mac\) on w1-host after \d+ s: requeued/,
    );
    expect(kept.borrower.output).toMatch(
      /preempted once by gate job \d+, losing \d+ s of work/,
    );
    expect(kept.status).toMatch(
      /preempted for the gate in the last 24 h: 1 agent job, losing (\d+) s of their work \(1 fast for fast mac, \1 s\)/,
    );
    expect(unlent.starts).toEqual(["after-first"]);
    expect(unpreempted.gate).toBe("waited");
    expect(relent.starts).toEqual(["before-first", "before-first"]);
  });
});
