import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { cappedJob, mustStart } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  here,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function besideLiveUse(
  plant: string,
): Promise<{
  exits: Array<number>;
  started: number;
  ended: number;
  output: string;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "group", memory: 700 });
  const holder = scheduler.run([
    "--mem",
    "300",
    "--",
    process.execPath,
    "-e",
    "const held = []; for (let i = 0; i < 8; i++) held.push(Buffer.alloc(40e6, 1)); setTimeout(() => held.length, 8000)",
  ]);
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"), {
    readOnly: true,
  });
  const live = (): number =>
    Number(
      (
        db.prepare("SELECT live FROM jobs WHERE id = 1").get() as
          | { live: number | null }
          | undefined
      )?.live ?? 0,
    );
  await reached(() => live() > 330, 20_000, holder.output);
  const beside = scheduler.run(["--mem", "380", "--", "true"]);
  const exits = await Promise.all([holder.done, beside.done]);
  scheduler.stop();
  const times = db
    .prepare("SELECT id, started, ended FROM jobs ORDER BY id")
    .all() as Array<{ id: number; started: number; ended: number }>;
  db.close();
  return {
    exits,
    ended: times[0]?.ended ?? 0,
    started: times[1]?.started ?? 0,
    output: `${holder.output()}\n${beside.output()}`,
  };
}

async function shownMemory(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 8000, parts: "fast mac=1000" });
  const file = path.join(scheduler.root, "started");
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "3000",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `touch ${file}; sleep 2`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(() => existsSync(file), 10_000, run.output);
  const status = scheduler.status();
  await within(run, 10_000);
  scheduler.stop();
  return status;
}

async function rangedGrant(
  plant: string,
  agentMemory: number,
): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 4000, parts: "fast mac=1000" });
  const agentStarted = path.join(scheduler.root, "agent");
  const ended = path.join(scheduler.root, "ended");
  const agent =
    agentMemory > 0
      ? scheduler.run([
          "--mem",
          String(agentMemory),
          "--label",
          "agent",
          "--",
          "sh",
          "-c",
          `touch ${agentStarted}; sleep 6; touch ${ended}`,
        ])
      : null;
  if (agent != null)
    await reached(() => existsSync(agentStarted), 10_000, agent.output);
  const file = path.join(scheduler.root, "granted");
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "2500",
      "--workers",
      "11",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `echo $NATIVIUM_JOB_MEMORY_MB $NATIVIUM_JOB_WORKERS $([ -e ${ended} ] && echo waited || echo at-once) > ${file}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run, 20_000);
  if (agent != null) await within(agent, 20_000);
  scheduler.stop();
  return existsSync(file) ? readFileSync(file, "utf8").trim() : run.output();
}

async function reportedWorkers(
  plant: string,
): Promise<Array<{ exit: unknown; used: unknown }>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  for (const value of ["3", "many"]) {
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      `echo started; echo workers=${value} > "$NATIVIUM_JOB_REPORT"`,
    ]);
    await within(run, 20_000);
    mustStart(run.output());
  }
  scheduler.stop();
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"));
  const rows = db.prepare("SELECT exit, used FROM jobs ORDER BY id").all();
  db.close();
  return rows.map(({ exit, used }) => ({ exit, used }));
}

async function fittedCluster(
  plant: string,
  given: number | null,
  isRaced: boolean,
  plan: string | null = null,
): Promise<Awaited<ReturnType<typeof cluster>>> {
  const scheduler = await cluster(plant);
  await scheduler.restart(300, "SIGKILL", () => {
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
    );
    const insert = db.prepare(
      "INSERT INTO jobs (spec, state, worker, attempt, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, 'done', 'w1', 1, ?, ?, ?, 0, ?, ?, ?, ?)",
    );
    const now = Date.now();
    const samples = [2, 8, 2, 8, 2, 8].map((workers) => ({
      workers,
      peak: 1000 + workers * 250,
    }));
    if (isRaced) samples.push({ workers: 2, peak: 40 });
    for (const { workers, peak } of samples)
      insert.run(
        JSON.stringify({
          label: "fast mac",
          class: "gate",
          dims: {},
          devices: [],
          checkout: null,
          commit: null,
          tree: null,
          staged: null,
          toolchain: {},
          limit: 900,
          memory: 2500,
          workers,
          command: ["true"],
          env: {},
          nice: 0,
          wait: 1800,
        }),
        now,
        now,
        now,
        peak,
        given ?? workers,
        given == null ? null : workers,
        plan,
      );
    db.close();
  });
  await scheduler.worker("w1", { memory: 8000, parts: "fast mac=1000" });
  return scheduler;
}

async function regranted(plant: string): Promise<string> {
  const scheduler = await fittedCluster(plant, null, false, "[1000]");
  const file = path.join(scheduler.root, "regranted");
  const plan = "[1000,1000,1000,1000,1000,1000,1000,1000]";
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "2500",
      "--workers",
      "8",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `d=$(dirname "$NATIVIUM_JOB_REGRANT"); echo 'plan=${plan}' >> "$NATIVIUM_JOB_REPORT"; i=0; while [ ! -f "$NATIVIUM_JOB_REGRANT" ] && [ $i -lt 500 ]; do sleep 0.02; i=$((i+1)); done; echo "given=$NATIVIUM_JOB_WORKERS $(cat "$NATIVIUM_JOB_REGRANT" 2>/dev/null) cap=$(node -p "JSON.parse(require('fs').readFileSync('$d/local.json', 'utf8')).memory")" > ${file}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run, 30_000);
  scheduler.stop();
  return existsSync(file) ? readFileSync(file, "utf8").trim() : run.output();
}

async function regrantedAfterStart(plant: string): Promise<string> {
  const scheduler = await fittedCluster(plant, null, false, "[1000]");
  const file = path.join(scheduler.root, "regranted");
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "2500",
      "--workers",
      "8",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `echo 'workers=1' >> "$NATIVIUM_JOB_REPORT"; echo 'plan=[1000,1000,1000,1000,1000,1000,1000,1000]' >> "$NATIVIUM_JOB_REPORT"; sleep 2; if [ -f "$NATIVIUM_JOB_REGRANT" ]; then echo regranted; else echo kept; fi > ${file}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run, 30_000);
  scheduler.stop();
  return existsSync(file) ? readFileSync(file, "utf8").trim() : run.output();
}

async function fittedGrants(
  plant: string,
  given: number | null = null,
  isRaced = false,
): Promise<Array<string>> {
  const runs = await Promise.all(
    ["2", "8"].map(async (workers) => {
      const scheduler = await fittedCluster(
        plant,
        given,
        isRaced && workers === "8",
      );
      const status = scheduler.status();
      const file = path.join(scheduler.root, `granted-${workers}`);
      const run = scheduler.run(
        [
          "--class",
          "gate",
          "--mem",
          "2500",
          "--workers",
          workers,
          "--label",
          "fast mac",
          "--",
          "sh",
          "-c",
          `echo $NATIVIUM_JOB_MEMORY_MB $NATIVIUM_JOB_FIT > ${file}`,
        ],
        { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
      );
      await within(run, 20_000);
      scheduler.stop();
      return {
        grant: existsSync(file)
          ? readFileSync(file, "utf8").trim()
          : run.output(),
        reserved: /fast mac \d+ MB, [^;)]*/.exec(status)?.[0] ?? status,
      };
    }),
  );
  return [...runs.map(({ grant }) => grant), runs[0]?.reserved ?? ""];
}

async function gateCap(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 4000, parts: "fast linux=100" });
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "300",
      "--label",
      "fast linux",
      "--",
      "timeout",
      "20",
      process.execPath,
      "-e",
      "console.log('started'); const held = []; for (let i = 0; i < 6; i++) held.push(Buffer.alloc(50e6, 1)); setTimeout(() => held.length, 7000)",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  const exit = await within(run, 30_000);
  scheduler.stop();
  mustStart(run.output());
  return { exit, output: run.output() };
}

const JOB_142 = {
  shown: "MemoryPeak=6442450944\nResult=oom-kill\n",
  journal:
    "Dec 19 10:17:17 muktedir systemd[1616]: Started nativium-job-142-1-da9468df.service - [systemd-run] /usr/bin/env -i HOME=/home/firatciftci\nDec 19 10:18:26 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: systemd-oomd killed some process(es) in this unit.\nDec 19 10:18:26 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: Main process exited, code=killed, status=9/KILL\nDec 19 10:18:27 muktedir systemd[1616]: nativium-job-142-1-da9468df.service: Failed with result 'oom-kill'.\n",
};

function classified(
  plant: string,
  recorded: { shown: string; journal: string; slice?: string },
): { exit: number; report: string; isOver: boolean } | null {
  const code = `const { classifyKill } = await import(${JSON.stringify(path.join(here, "kills.ts"))}); process.stdout.write(JSON.stringify(classifyKill({ id: 142, host: "muktedir", peak: 5733, memory: 6000, ...${JSON.stringify(recorded)} })));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { exit: number; report: string; isOver: boolean } | null;
}

describe("the scheduler", () => {
  it("shows a running job's grant, request, and estimate separately in status, and the control that leaves out the grant shows only the request and the estimate", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      shownMemory(""),
      shownMemory("request-as-grant"),
    ]);
    expect(kept).toMatch(
      /^job \d+ running gate fast mac on w1, attempt 1, submitted by [^,]+, granted 3000 MB, requested 3000 MB, estimated \d+ MB$/m,
    );
    expect(planted).toMatch(
      /^job \d+ running gate fast mac on w1, .*requested 3000 MB, estimated \d+ MB$/m,
    );
    expect(planted).not.toContain("granted");
  });

  it("grants a gate part as much of its need as is free when it starts, never waiting on agents and never less than its share of the reservation, with its workers sized to the grant, and the controls that wait for the whole need or hold it to its share fail", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        rangedGrant("", 0),
        rangedGrant("", 2000),
        rangedGrant("", 3000),
        rangedGrant("full-want", 3000),
        rangedGrant("no-idle-borrow", 0),
      ]),
    ).toEqual([
      "2500 11 at-once",
      "2000 8 at-once",
      "1000 4 at-once",
      "2500 11 waited",
      "1000 4 at-once",
    ]);
  });

  it("fits a gate part's memory to its workers from runs at 2 and 8 workers, so each run's need follows its own workers and its job carries the fit with the same margin, and the control that pools every run's peak gives both the same and carries the seed", async ({
    expect,
  }) => {
    const [kept, planted, unexported, raced] = await Promise.all([
      fittedGrants(""),
      fittedGrants("pooled-max"),
      fittedGrants("no-fit-env"),
      fittedGrants("", null, true),
    ]);
    expect(kept).toEqual([
      "1650 base=1100 worker=275",
      "3300 base=1100 worker=275",
      "fast mac 3300 MB, 1.1 × fit base 1000 MB + W × cost 250 MB at W = 8, from 6 samples up to W = 8",
    ]);
    expect(planted[0]).toBe(planted[1]);
    expect(planted[0]).toMatch(/^\d+ seed$/);
    expect(unexported.slice(0, 2)).toEqual(["1650 seed", "3300 seed"]);
    expect(raced[0]).toBe("1650 base=1100 worker=275");
    expect(raced[1]).toMatch(/^\d+ base=\d+ worker=\d+$/);
    expect(raced[1]).not.toBe("3300 base=1100 worker=275");
  });

  it("records the worker count a job writes as workers=N to NATIVIUM_JOB_REPORT, ignores one that isn't a positive whole number, and the control that never reads the file records none", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reportedWorkers(""),
      reportedWorkers("no-report"),
    ]);
    expect(kept).toEqual([
      { exit: 0, used: 3 },
      { exit: 0, used: null },
    ]);
    expect(planted).toEqual([
      { exit: 0, used: null },
      { exit: 0, used: null },
    ]);
  });

  it("fits a gate part on the workers it reported using in NATIVIUM_JOB_REPORT over the count it was given, and the control that fits on the given count finds no slope, since every run was given the same count", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      fittedGrants("", 11),
      fittedGrants("fit-given", 11),
    ]);
    expect(kept).toEqual([
      "1650 base=1100 worker=275",
      "3300 base=1100 worker=275",
      "fast mac 3300 MB, 1.1 × fit base 1000 MB + W × cost 250 MB at W = 8, from 6 samples up to W = 8",
    ]);
    for (const grant of planted.slice(0, 2))
      expect(grant).toMatch(/^\d+ base=\d+ worker=\d+$/);
    expect(planted[2]).toContain("all at one W");
  });

  it("caps a gate part at 1.5 times its request when the estimate it was granted is smaller, and the control that caps at the grant kills it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      gateCap("no-idle-borrow"),
      gateCap("no-idle-borrow,granted-cap"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toContain("cap 150 MB (1.5 × budget 100 MB)");
  });

  it("classifies job 142's recorded systemd-oomd kill below its cap as host pressure and a kill at the cap as exceeding it, each an infrastructure exit naming its peak and cap, and the control that swaps the two classes reports each as the other", ({
    expect,
  }) => {
    const capped = {
      shown: "MemoryPeak=9437184000\nResult=oom-kill\n",
      journal: JOB_142.journal.replace(/\n[^\n]*systemd-oomd killed[^\n]*/, ""),
    };
    const pressure = classified("", JOB_142);
    expect(pressure?.exit).toBe(75);
    expect(pressure?.isOver).toBe(false);
    expect(pressure?.report).toContain(
      "systemd-oomd killed job 142 on muktedir under host-wide memory pressure, below its cap: peak 6144 MB of its 6000 MB budget (cap 9000 MB)",
    );
    const atCap = classified("", capped);
    expect(atCap?.exit).toBe(75);
    expect(atCap?.isOver).toBe(true);
    expect(atCap?.report).toContain(
      "scheduler: infrastructure failure: job 142 exceeded its memory cap: peak 9000 MB, cap 9000 MB (1.5 × budget 6000 MB), killed by the kernel at its unit's MemoryMax",
    );
    expect(
      classified("", { shown: "Result=success\n", journal: "" }),
    ).toBeNull();
    expect(classified("swapped-kills", JOB_142)?.isOver).toBe(true);
    expect(classified("swapped-kills", capped)?.isOver).toBe(false);
  });

  it("classifies a kernel kill below the job's cap inside the jobs slice as the slice's limit, not the job's cap, and the control that reads every kernel kill as the job's cap blames the job", ({
    expect,
  }) => {
    const inSlice = {
      shown: "MemoryPeak=6442450944\nResult=oom-kill\n",
      journal: JOB_142.journal.replace(/\n[^\n]*systemd-oomd killed[^\n]*/, ""),
      slice: "nativium-jobs.slice",
    };
    expect(classified("", inSlice)?.report).toContain(
      "when the jobs there together reached nativium-jobs.slice's memory limit: peak 6144 MB, over its 6000 MB budget",
    );
    expect(classified("slice-as-cap", inSlice)?.report).toContain(
      "job 142 exceeded its memory cap: peak 6144 MB, cap 9000 MB",
    );
  });

  it("kills a job whose summed memory stays above 1.5 times its budget for 5 s under the process-group supervisor, ends its client with an infrastructure exit naming its peak and cap, and records the kill for its label's next grant; the control without the cap lets it finish, and the control that reports the kill as the job's own exit leaves it out of the client's infrastructure failures", async ({
    expect,
  }) => {
    const [kept, planted, unnamed] = await Promise.all([
      cappedJob("", "group"),
      cappedJob("no-memory-cap", "group"),
      cappedJob("kill-as-job-exit", "group"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /scheduler: infrastructure failure: job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the worker after it stayed above its cap for 5 s/,
    );
    expect(kept.killed).toBe(true);
    expect(planted.exit, planted.output).toBe(0);
    expect(planted.killed).toBe(false);
    expect(unnamed.exit, unnamed.output).toBe(137);
    expect(unnamed.output).not.toContain("scheduler: infrastructure failure");
  });
  it("counts a running job sampled above its grant at its live use, so on a 700 MB worker a 380 MB job waits beside a 300 MB job holding over 330 MB until it ends, though it fits beside the grant, and the control that counts the grant only starts it beside", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      besideLiveUse(""),
      besideLiveUse("grant-only"),
    ]);
    expect(kept.exits, kept.output).toEqual([0, 0]);
    expect(planted.exits, planted.output).toEqual([0, 0]);
    expect(kept.started, kept.output).toBeGreaterThanOrEqual(kept.ended);
    expect(planted.started, planted.output).toBeLessThan(planted.ended);
  });
  it("regrants a gate part from its own plan once it reports one: a cold 8-file part after a warm 1-file part starts at 1 worker and is regranted 8 workers and their memory, which the worker raises its cap to before it writes the regrant file, and the controls that size from the last part's plan and that write the file before raising the cap each show", async ({
    expect,
  }) => {
    const kept = await regranted("");
    const [, memory, cap] =
      /^given=1 memory=(\d+) workers=8 cap=(\d+)$/.exec(kept) ?? [];
    expect(memory, kept).toBeDefined();
    expect(Number(cap)).toBe(Number(memory));
    expect(await regranted("last-plan-sizing")).toMatch(
      /^given=1 memory=\d+ workers=1 cap=\d+$/,
    );
    const early = await regranted("regrant-before-raise");
    const [, wanted, held] =
      /^given=1 memory=(\d+) workers=8 cap=(\d+)$/.exec(early) ?? [];
    expect(Number(held), early).toBeLessThan(Number(wanted));
  }, 120_000);
  it("doesn't regrant a part that started its tests on its first grant, since a regrant can't add Vitest workers to a running part and its memory would sit unused, as job 1822's regrant to 14528 MB and 10 workers came after Vitest started with 2, and the control that regrants after the start writes the regrant", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      regrantedAfterStart(""),
      regrantedAfterStart("regrant-after-start"),
    ]);
    expect(kept).toBe("kept");
    expect(planted).toBe("regranted");
  }, 60_000);
});
