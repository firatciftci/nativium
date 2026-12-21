import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { measuredGates, mustStart } from "./scheduler-arms-fixture.ts";
import { cluster, CREDENTIAL, reached, within } from "./scheduler-fixture.ts";

async function refusedOversized(
  plant: string,
  memory: number,
  wait: Array<string> = [],
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 15_720, parts: "fast linux=7860" });
  const agentFile = path.join(scheduler.root, "agent");
  const isHoldable = memory <= 15_720;
  const agent = isHoldable
    ? scheduler.run([
        "--class",
        "background",
        "--mem",
        "1000",
        "--",
        "sh",
        "-c",
        `touch ${agentFile}; sleep 12`,
      ])
    : null;
  if (agent != null)
    await reached(() => existsSync(agentFile), 10_000, agent.output);
  const run = scheduler.run([
    "--class",
    "fast",
    "--mem",
    String(memory),
    ...wait,
    "--",
    "echo",
    "ran",
  ]);
  const exit = await within(run, 15_000);
  if (agent != null) await within(agent, 15_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function derivedHost(
  plant: string,
): Promise<{
  slots: number;
  capacity: number;
  exit: number | null;
  output: string;
}> {
  const scheduler = await cluster(plant);
  const total = Math.floor(os.totalmem() / 2 ** 20);
  await scheduler.worker("w1", {
    memory: 4000,
    baseline: total - 2048 - 3000,
    slots: "",
    parts: "fast linux=1000",
  });
  const started =
    /(\d+) slots, (\d+) MB/.exec(
      readFileSync(path.join(scheduler.root, "w1.log"), "utf8"),
    ) ?? [];
  const run = scheduler.run([
    "--class",
    "background",
    "--mem",
    "3500",
    "--",
    "echo",
    "ran",
  ]);
  const exit = await within(run, 15_000);
  scheduler.stop();
  return {
    slots: Number(started[1]),
    capacity: Number(started[2]),
    exit,
    output: run.output(),
  };
}

async function changedRequest(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000, parts: "probe=500" });
  await measuredGates(plant, scheduler);
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "200",
      "--label",
      "probe",
      "--",
      process.execPath,
      "-e",
      "console.log('started'); const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run, 10_000);
  mustStart(run.output());
  await delay(1500);
  const reserved =
    /reserved for the gate \([^)]*\)/.exec(scheduler.status())?.[0] ?? "";
  scheduler.stop();
  return reserved;
}

async function flooredParts(
  plant: string,
  host: {
    memory: number;
    parts: string;
    floor: number;
    part: string;
    agent: string;
    skip?: string;
  },
): Promise<{
  status: string;
  budget: string;
  agent: number | null;
  line: string;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: host.memory,
    parts: host.parts,
    floor: host.floor,
  });
  const file = path.join(scheduler.root, "budget");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "14000",
      "--label",
      host.part,
      ...(host.skip == null ? [] : ["--skip", host.skip]),
      "--",
      "sh",
      "-c",
      `echo $NATIVIUM_JOB_MEMORY_MB > ${file}; sleep 4`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(
    () => existsSync(file),
    10_000,
    () => scheduler.status(),
  );
  const status = scheduler.status();
  const agent = scheduler.run([
    "--class",
    "fast",
    "--mem",
    host.agent,
    "--",
    "echo",
    "started",
  ]);
  const agentExit = await within(agent, 15_000);
  if (agentExit === 0) mustStart(agent.output());
  await within(gate, 15_000);
  scheduler.stop();
  return {
    status: /reserved for the gate \([^)]*\)/.exec(status)?.[0] ?? "",
    budget: readFileSync(file, "utf8").trim(),
    agent: agentExit,
    line: /job \d+ running gate [^\n]*/.exec(status)?.[0] ?? "",
  };
}

async function besideGate(
  plant: string,
): Promise<{
  during: boolean;
  exit: number | null;
  output: string;
  status: string;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 15_720,
    parts: "fast linux=14000",
    floor: 6000,
    devices: "sn-android=android:1",
  });
  const running = path.join(scheduler.root, "gate-running");
  const seen = path.join(scheduler.root, "device-seen");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "14000",
      "--label",
      "fast linux",
      "--",
      "sh",
      "-c",
      `touch ${running}; sleep 8; rm ${running}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(() => existsSync(running), 10_000, gate.output);
  const status = scheduler.status();
  const device = scheduler.run([
    "--class",
    "device",
    "--device",
    "sn-android",
    "--mem",
    "7300",
    "--",
    "sh",
    "-c",
    `echo started; [ -e ${running} ] && touch ${seen}; sleep 1`,
  ]);
  const exit = await within(device, 30_000);
  mustStart(device.output());
  await within(gate, 30_000);
  scheduler.stop();
  return {
    during: existsSync(seen),
    exit,
    output: device.output(),
    status: /reserved for the gate \([^)]*\)/.exec(status)?.[0] ?? "",
  };
}

describe("the scheduler", () => {
  it("queues a job larger than the room outside the gate's reservation, noting it runs while the reservation is lent, and refuses at submit, with exit 75 naming the request, the host, and its capacity, only a job no host can ever hold, while the control that refuses past the reservation refuses the first and the control that queues everything holds the second until its wait runs out", async ({
    expect,
  }) => {
    const [lent, refused, planted, queued] = await Promise.all([
      refusedOversized("", 12_000),
      refusedOversized("", 16_000),
      refusedOversized("refuse-past-reserve", 12_000),
      refusedOversized("queue-oversized", 16_000, ["--wait", "8"]),
    ]);
    expect(lent.exit, lent.output).toBe(0);
    expect(lent.output).toMatch(/^ran$/m);
    expect(lent.output).toMatch(
      /asks for 12000 MB, more than the room outside the gate's reservation on every host, so it starts only while no gate needs that reservation/,
    );
    expect(refused.exit, refused.output).toBe(75);
    expect(refused.output).toContain(
      "this fast job asks for 16000 MB, more than any host can ever hold: w1-host holds 15720 MB; ask for at most 15720 MB",
    );
    expect(refused.output).not.toContain("waiting");
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toContain(
      "more than will ever fit outside the gate's reservation",
    );
    expect(queued.exit, queued.output).toBe(75);
    expect(queued.output).toContain("waited 8 s without starting");
  });

  it("offers a host's memory less its measured baseline and a 2048 MB margin, takes its slots from its gate parts plus one agent slot per 6 cores and never fewer than 3, and still refuses at submit a job larger than that offer, while the control that ignores the baseline admits the job and the control that keeps 3 slots keeps 3", async ({
    expect,
  }) => {
    const [derived, ignored, fixed] = await Promise.all([
      derivedHost(""),
      derivedHost("capacity-ignores-baseline"),
      derivedHost("fixed-slots"),
    ]);
    expect(derived.capacity).toBe(3000);
    expect(derived.slots).toBe(
      1 + Math.max(3, Math.floor(os.availableParallelism() / 6)),
    );
    expect(derived.exit, derived.output).toBe(75);
    expect(derived.output).toContain(
      "more than any host can ever hold: w1-host holds 3000 MB",
    );
    expect(ignored.capacity).toBe(4000);
    expect(ignored.exit, ignored.output).toBe(0);
    expect(ignored.output).toMatch(/^ran$/m);
    expect(fixed.slots).toBe(3);
  });

  it("measures a gate part only at its current request, so a changed request starts from the seed, and the control that pools every request keeps the old measurement", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      changedRequest(""),
      changedRequest("any-request"),
    ]);
    expect(kept).toBe(
      "reserved for the gate (probe 500 MB, seed, 1 of 5 measured at its 200 MB request)",
    );
    expect(planted).toMatch(
      /^reserved for the gate \(probe \d+ MB, 1\.1 × \d+ MB from 6 gates at its 200 MB request\)$/,
    );
  });

  it("never reserves past the agents' floor, warning in status and throttling the gate parts to what's left, so a 6000 MB agent still runs on a 15720 MB host and an 8000 MB agent beside a 15564 MB fast full estimate on a 20000 MB host, and the control without the floor grants the parts their whole want", async ({
    expect,
  }) => {
    const muktedir = {
      memory: 15_720,
      parts: "fast linux=14000",
      floor: 6000,
      part: "fast linux",
      agent: "6000",
    };
    const karger = {
      memory: 20_000,
      parts: "fast mac=6000/fast full=15564,hosts=4000",
      floor: 8000,
      part: "fast full",
      agent: "8000",
    };
    const [kept, planted, keptKarger, plantedKarger] = await Promise.all([
      flooredParts("no-idle-borrow", muktedir),
      flooredParts("no-idle-borrow,no-agent-floor", muktedir),
      flooredParts("no-idle-borrow", karger),
      flooredParts("no-idle-borrow,no-agent-floor", karger),
    ]);
    expect(kept.status).toContain(
      "warning: the parts want 14000 MB, which would leave agents less than their 6000 MB floor, so each part runs throttled within fast linux 9720 MB",
    );
    expect(kept.budget).toBe("9720");
    expect(kept.agent).toBe(0);
    expect(planted.budget).toBe("14000");
    expect(keptKarger.status).toContain(
      "warning: the parts want 19564 MB, which would leave agents less than their 8000 MB floor, so each part runs throttled within fast full 9546 MB, hosts 2453 MB",
    );
    expect(keptKarger.budget).toBe("9546");
    expect(keptKarger.agent).toBe(0);
    expect(plantedKarger.budget).toBe("15564");
  });
  it("grants a gate part the share of each gate part its gate skips, so a gate that skips hosts gives fast full the whole gate share, and the control that ignores the skip keeps fast full at its throttled share", async ({
    expect,
  }) => {
    const karger = {
      memory: 20_000,
      parts: "fast mac=6000/fast full=15564,hosts=4000",
      floor: 8000,
      part: "fast full",
      agent: "8000",
    };
    const [skipped, whole, planted] = await Promise.all([
      flooredParts("no-idle-borrow", { ...karger, skip: "hosts" }),
      flooredParts("no-idle-borrow", karger),
      flooredParts("no-idle-borrow,skip-ignored", { ...karger, skip: "hosts" }),
    ]);
    expect(skipped.budget, skipped.line).toBe("11999");
    expect(skipped.line).toContain("with hosts skipped");
    expect(skipped.agent).toBe(0);
    expect(whole.budget).toBe("9546");
    expect(planted.budget).toBe("9546");
  });
  it("caps a worker's gate reservation so the largest device job it serves fits beside a gate, so an Android device job starts beside a running gate and isn't preempted, and the uncapped control makes it wait for the gate or borrow", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      besideGate("no-idle-borrow"),
      besideGate("no-idle-borrow,uncapped-reserve"),
    ]);
    expect(kept.status).toContain(
      "less than the largest recent device job here, 7300 MB, so each part runs throttled within fast linux 8420 MB",
    );
    for (const { exit, output } of [kept, planted])
      expect(exit, output).toBe(0);
    expect(kept.during, kept.output).toBe(true);
    expect(kept.output).not.toContain("preempted");
    expect(
      !planted.during || planted.output.includes("preempted"),
      planted.output,
    ).toBe(true);
  });
});
