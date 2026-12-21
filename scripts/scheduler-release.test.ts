import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";

function lines(file: string): Array<string> {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
}

async function boundedRelease(
  plant: string,
): Promise<{ delay: number | null; hasPreempted: boolean; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.1 });
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=4000",
  });
  const started = path.join(scheduler.root, "started");
  const borrowers = ["first", "borrower"].map((label) =>
    scheduler.run([
      "--mem",
      "3000",
      "--label",
      label,
      "--",
      "sh",
      "-c",
      `trap "" TERM; echo ${label} >> ${started}; sleep 60`,
    ]),
  );
  if (!(await didHappen(() => lines(started).length === 2, 15_000)))
    throw new Error(
      `the first job and its borrower didn't both start: ${lines(started).join(", ")}`,
    );
  const gateFile = path.join(scheduler.root, "gate-started");
  const submitted = Date.now();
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
      `touch ${gateFile}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  const delay = (await didHappen(() => existsSync(gateFile), 12_000))
    ? Date.now() - submitted
    : null;
  if (delay != null) await within(gate, 20_000);
  const hasPreempted = borrowers.some((run) =>
    run.output().includes("preempted by gate job"),
  );
  scheduler.stop();
  return { delay, hasPreempted, output: gate.output() };
}

async function preemptedDevice(
  plant: string,
): Promise<{
  hasPreempted: boolean;
  hasGateStarted: boolean;
  isOldAlive: boolean;
  hasShared: boolean;
  hasFollowed: boolean;
  status: string;
}> {
  const scheduler = await cluster(`no-hard-stop${plant}`, { scale: 0.1 });
  await scheduler.worker("w1", {
    memory: 12_000,
    slots: 4,
    parts: "fast mac=4000",
    devices: "sn-android=android:1",
  });
  const file = path.join(scheduler.root, "pids");
  const second = path.join(scheduler.root, "second");
  const device = ["--class", "background", "--device", "sn-android", "--mem"];
  const run = scheduler.run([
    ...device,
    "9000",
    "--",
    "sh",
    "-c",
    `[ -e ${file} ] && exit 0; trap "" TERM; echo $$ > ${file}; while :; do sleep 0.1; done`,
  ]);
  try {
    await reached(() => pids(file).length === 1, 15_000, run.output);
    const gate = scheduler.run(
      ["--class", "gate", "--mem", "4000", "--label", "fast mac", "--", "true"],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    const hasGateStarted = (await within(gate, 12_000)) === 0;
    scheduler.run([...device, "100", "--", "touch", second]);
    const hasShared = await didHappen(() => existsSync(second), 4000);
    const status = scheduler.status();
    const isOldAlive = pids(file).some((pid) => isAlive(pid));
    killAll(file);
    const hasFollowed = await didHappen(() => existsSync(second), 20_000);
    const hasPreempted = run.output().includes("preempted by gate job");
    return {
      hasPreempted,
      hasGateStarted,
      isOldAlive,
      hasShared,
      hasFollowed,
      status,
    };
  } finally {
    killAll(file);
    scheduler.stop();
  }
}

async function startAfterEnd(
  plant: string,
): Promise<{ delay: number; output: string }> {
  const scheduler = await cluster(plant, { scale: 1 });
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=4000",
  });
  const file = path.join(scheduler.root, "pids");
  const ended = path.join(scheduler.root, "ended");
  const started = path.join(scheduler.root, "started");
  const borrowers = ["first", "borrower"].map((label) =>
    scheduler.run([
      "--mem",
      "3000",
      "--label",
      label,
      "--",
      "sh",
      "-c",
      `[ -e ${ended} ] && exit 0; trap "touch ${ended}; exit 0" TERM; echo $$ >> ${file}; while :; do sleep 0.1; done`,
    ]),
  );
  const output = (): string => borrowers.map((run) => run.output()).join("\n");
  try {
    await reached(() => pids(file).length === 2, 60_000, output);
    const gate = scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "4000",
        "--label",
        "fast mac",
        "--",
        "touch",
        started,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    await reached(
      () => existsSync(started) && existsSync(ended),
      60_000,
      () => `${gate.output()}\n${output()}`,
    );
    return {
      delay: statSync(started).mtimeMs - statSync(ended).mtimeMs,
      output: gate.output(),
    };
  } finally {
    killAll(file);
    scheduler.stop();
  }
}

describe("the scheduler", () => {
  it("starts a gate part as soon as the job it preempted has ended, through the poll that is already open; the control that reports no end leaves it waiting for the next poll, and the control that drops that poll loses the start", async ({
    expect,
  }) => {
    const [kept, silent, dropped] = await Promise.all([
      startAfterEnd(""),
      startAfterEnd("silent-end"),
      startAfterEnd("dropped-poll"),
    ]);
    expect(kept.delay, kept.output).toBeLessThan(5000);
    expect(kept.output).not.toContain("the dispatch was lost");
    expect(silent.delay, silent.output).toBeGreaterThan(5000);
    expect(dropped.output).toContain("the dispatch was lost");
  }, 180_000);

  it("keeps a preempted job's device until its old attempt has ended, past the bound at which a gate part takes its memory, and the control that lends the device with the memory gives it to the next job beside the old attempt", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      preemptedDevice(""),
      preemptedDevice(",lent-device"),
    ]);
    const { status, ...held } = kept;
    expect(held, status).toEqual({
      hasPreempted: true,
      hasGateStarted: true,
      isOldAlive: true,
      hasShared: false,
      hasFollowed: true,
    });
    expect(planted.hasPreempted, planted.status).toBe(true);
    expect(planted.hasGateStarted).toBe(true);
    expect(planted.isOldAlive, "the old attempt is alive").toBe(true);
    expect(planted.hasShared, "the next job runs on its device").toBe(true);
  }, 120_000);

  it("starts a gate part within the release bound after preempting a borrower that ignores its stop, logging its wait as queue and preemption, and the control without the bound leaves the part waiting", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      boundedRelease("no-hard-stop"),
      boundedRelease("no-hard-stop,unbounded-release"),
    ]);
    expect(kept.hasPreempted, kept.output).toBe(true);
    expect(kept.delay, kept.output).not.toBeNull();
    expect(kept.delay).toBeLessThan(8000);
    expect(kept.output).toMatch(
      /after \d+ s in the queue and \d+ s for preempted jobs to release their memory/,
    );
    expect(planted.hasPreempted, planted.output).toBe(true);
    expect(planted.output).toMatch(/^scheduler: job \d+ \(gate fast mac\)$/m);
    expect(planted.delay, planted.output).toBeNull();
  }, 90_000);
});
