import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  placed,
  within,
} from "./scheduler-fixture.ts";

async function partsBesideAgent(
  plant: string,
): Promise<{ started: Array<number | null>; budgets: Array<number> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 20_000,
    parts: "fast mac=6000,hosts=4000",
  });
  const agentFile = path.join(scheduler.root, "agent");
  const agent = scheduler.run([
    "--class",
    "fast",
    "--mem",
    "7200",
    "--",
    "sh",
    "-c",
    `touch ${agentFile}; sleep 10`,
  ]);
  await didHappen(() => existsSync(agentFile), 10_000);
  const submitted = Date.now();
  const part = (label: string, memory: string): { file: string; run: Run } => {
    const file = path.join(scheduler.root, label.replaceAll(" ", "-"));
    const run = scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        memory,
        "--label",
        label,
        "--",
        "sh",
        "-c",
        `echo $NATIVIUM_JOB_MEMORY_MB > ${file}; sleep 6`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    return { file, run };
  };
  const parts = [part("fast mac", "15000"), part("compile-hosts ios", "8000")];
  const started = await Promise.all(
    parts.map(async ({ file }) =>
      (await didHappen(() => existsSync(file), 4000))
        ? Date.now() - submitted
        : null,
    ),
  );
  await Promise.all(
    [agent, ...parts.map(({ run }) => run)].map(async ({ done }) =>
      within(done, 20_000),
    ),
  );
  const budgets = parts.map(({ file }) =>
    Number(readFileSync(file, "utf8").trim()),
  );
  scheduler.stop();
  return { started, budgets };
}

async function partsBesideFullSlots(
  plant: string,
): Promise<{ agents: number; started: Array<boolean> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 20_000,
    slots: 3,
    parts: "fast mac=1000,hosts=1000",
  });
  const agentFile = path.join(scheduler.root, "agents");
  const ended = path.join(scheduler.root, "ended");
  const agents = ["device", "fast", "background"].map((klass) =>
    scheduler.run([
      "--class",
      klass,
      "--mem",
      "500",
      "--",
      "sh",
      "-c",
      `echo ${klass} >> ${agentFile}; sleep 8; touch ${ended}`,
    ]),
  );
  const running = await placed(scheduler, agents);
  const parts = ["fast mac", "compile-hosts ios"].map((label) => {
    const file = path.join(scheduler.root, label.replaceAll(" ", "-"));
    const run = scheduler.run(
      [
        "--class",
        "gate",
        "--mem",
        "500",
        "--label",
        label,
        "--",
        "sh",
        "-c",
        `[ -e ${ended} ] || touch ${file}; sleep 1`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    return { file, run };
  });
  await Promise.all(
    [...agents, ...parts.map(({ run }) => run)].map(async ({ done }) =>
      within(done, 60_000),
    ),
  );
  scheduler.stop();
  return {
    agents: running,
    started: parts.map(({ file }) => existsSync(file)),
  };
}

describe("the scheduler", () => {
  it("starts a gate's Mac part and hosts build within seconds of each other beside a 7200 MB agent on a 20000 MB host, each granted at least its own part's estimate and together the 2800 MB of agent memory left idle, told in NATIVIUM_JOB_MEMORY_MB, and the control with one reservation per host runs them in series", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      partsBesideAgent(""),
      partsBesideAgent("host-reserve"),
    ]);
    for (const started of kept.started) {
      expect(started).not.toBeNull();
      expect(started).toBeLessThan(3000);
    }
    const [mac = 0, hosts = 0] = kept.budgets;
    expect(mac).toBeGreaterThanOrEqual(6000);
    expect(hosts).toBeGreaterThanOrEqual(4000);
    expect(mac + hosts).toBe(12_800);
    expect(planted.started).toContain(null);
  });

  it("keeps a slot for each gate part, so a gate's parts start while every other slot is still taken, and the control without kept slots makes them wait until one frees", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      partsBesideFullSlots(""),
      partsBesideFullSlots("no-gate-slots"),
    ]);
    expect(kept).toEqual({ agents: 1, started: [true, true] });
    expect(planted).toEqual({ agents: 3, started: [false, false] });
  }, 120_000);
});
