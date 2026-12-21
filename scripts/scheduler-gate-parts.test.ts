import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function slotted(
  scheduler: { status: () => string },
  runs: Array<Run>,
): Promise<number> {
  let started = 0;
  const isSlotted = (): boolean => {
    const lines = scheduler.status().split("\n");
    started = 0;
    for (const run of runs) {
      const id = /^scheduler: job (\d+) /m.exec(run.output())?.[1];
      const line = lines.find((text) => text.startsWith(`job ${id} `));
      if (id == null || line == null) return false;
      if (/^job \d+ running /.test(line)) started += 1;
      else if (!line.includes("slots are taken")) return false;
    }
    return true;
  };
  if (!(await didHappen(isSlotted, 20_000)))
    throw new Error(
      `the agents never settled as running or waiting on a slot:\n${scheduler.status()}`,
    );
  return started;
}

async function partsBesideAgent(
  plant: string,
): Promise<{
  started: Array<number | null>;
  budgets: Array<number>;
  exits: Array<number | null>;
}> {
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
  await reached(
    () => existsSync(agentFile),
    10_000,
    () => scheduler.status(),
  );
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
  const exits = await Promise.all(
    [agent, ...parts.map(({ run }) => run)].map(async (run) =>
      within(run, 20_000),
    ),
  );
  const budgets = parts.map(({ file }) =>
    Number(readFileSync(file, "utf8").trim()),
  );
  scheduler.stop();
  return { started, budgets, exits };
}

async function partsBesideFullSlots(
  plant: string,
): Promise<{ agents: number; started: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 20_000,
    slots: 4,
    parts: "fast mac=1000,hosts=1000",
  });
  const agentFile = path.join(scheduler.root, "agents");
  const ended = path.join(scheduler.root, "ended");
  const agents = ["device", "fast", "background", "background"].map((klass) =>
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
  const running = await slotted(scheduler, agents);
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
        `[ -e ${ended} ] && echo waited > ${file} || echo at-once > ${file}; sleep 1`,
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    return { file, run };
  });
  const jobs = [...agents, ...parts.map(({ run }) => run)];
  const exits = await Promise.all(jobs.map(async (run) => within(run, 60_000)));
  if (exits.some((exit) => exit !== 0))
    throw new Error(
      `the jobs exited ${exits.join(", ")}, not all 0:\n${jobs.map((run) => run.output()).join("\n")}`,
    );
  scheduler.stop();
  return {
    agents: running,
    started: parts.map(({ file }) =>
      existsSync(file) ? readFileSync(file, "utf8").trim() : "never ran",
    ),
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
    expect(planted.exits).toEqual([0, 0, 0]);
    expect(planted.started).toContain(null);
  });

  it("keeps a slot for each gate part, so a gate's parts start while every other slot is still taken, and the control without kept slots makes them wait until one frees", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      partsBesideFullSlots(""),
      partsBesideFullSlots("no-gate-slots"),
    ]);
    expect(kept).toEqual({ agents: 2, started: ["at-once", "at-once"] });
    expect(planted).toEqual({ agents: 4, started: ["waited", "waited"] });
  }, 120_000);
});
