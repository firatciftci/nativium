import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "vitest";
import {
  ceiling,
  fitted,
  granted,
  makespan,
  modelOf,
  need,
  TARGET,
  workersFor,
} from "./fast-plan.ts";
import { vitestStep } from "./fast-steps.ts";

function repeated(ms: number, count: number): Array<number> {
  const list: Array<number> = [];
  while (list.length < count) list.push(ms);
  return list;
}

const COLD_MAC = [46_000, 41_000, 37_000, ...repeated(5800, 159)];
const WARM_MAC = [41_000, 12_000, 3000, 2000];
const COLD_LINUX = [99_000, 27_000, 27_000, ...repeated(2900, 246)];

describe("the fast suite's plan", () => {
  it("packs the longest files first, so a long file listed last doesn't land on a loaded worker", () => {
    expect(makespan([1, 1, 1, 1, 4], 2)).toBe(4);
    expect(makespan([5, 4, 3, 3, 3], 2)).toBe(10);
    expect(makespan([], 3)).toBe(0);
  });

  it("gives a cold part the fewest workers that bring it under the target, and a warm part the fewest the audits need", () => {
    const cold = workersFor("mac", COLD_MAC, 12);
    expect(cold).toBe(9);
    expect(makespan(COLD_MAC, cold)).toBeLessThanOrEqual(TARGET);
    expect(makespan(COLD_MAC, cold - 1)).toBeGreaterThan(TARGET);
    expect(workersFor("mac", WARM_MAC, 12)).toBe(2);
    expect(need(modelOf("mac"), cold)).toBeGreaterThan(need(modelOf("mac"), 2));
  });

  it("takes the longest file as the floor when it alone passes the target, and never more workers than the host's cores allow", () => {
    expect(workersFor("linux", COLD_LINUX, 24)).toBe(8);
    expect(workersFor("linux", [200_000, 200_000, 200_000], 24)).toBe(3);
    expect(workersFor("mac", COLD_MAC, 4)).toBe(3);
    expect(workersFor("mac", COLD_MAC, 1)).toBe(2);
  });

  it("gives a gate part the fewest workers that reach the shortest wall time within the workers it was given, not the cheapest plan under the target", () => {
    const warm = [
      53_000,
      38_000,
      36_000,
      21_000,
      20_000,
      ...repeated(3000, 16),
    ];
    expect(workersFor("linux", warm, 24)).toBe(2);
    const gate = workersFor("linux", warm, 24, 8);
    expect(gate).toBeGreaterThan(2);
    expect(gate).toBeLessThanOrEqual(8);
    expect(makespan(warm, gate)).toBe(makespan(warm, 8));
    expect(makespan(warm, gate - 1)).toBeGreaterThan(makespan(warm, 8));
    expect(workersFor("linux", [53_000, 5000, 5000], 24, 8)).toBe(2);
    expect(workersFor("linux", warm, 4, 8)).toBe(3);
  });

  it("seeds each part's memory above every cold peak measured for it", () => {
    const peaks: Record<"mac" | "linux" | "full", Record<number, number>> = {
      mac: { 2: 6854, 4: 5223, 6: 9098, 8: 7470, 12: 10_562 },
      linux: { 3: 7528, 5: 7157, 6: 10_702 },
      full: { 1: 6945, 2: 4176, 3: 11_282, 5: 7753 },
    };
    for (const [name, measured] of Object.entries(peaks))
      for (const [workers, peak] of Object.entries(measured))
        expect(
          need(modelOf(name as "mac" | "linux" | "full"), Number(workers)),
          `${name} on ${workers} workers`,
        ).toBeGreaterThanOrEqual(peak);
  });

  it("fits 5 full-part workers in the 12000 MB a gate's full part is reserved on Karger with muktedir off, since 2 workers on 8000 MB ran 309 cold files past the gate's 900 s limit", () => {
    expect(fitted(modelOf("full"), 11, 12_000)).toBe(5);
    const cold = Array.from({ length: 309 }, (_, index) =>
      index === 0 ? 50_000 : 6218,
    );
    expect(makespan(cold, 5)).toBeLessThan(450_000);
  });

  it("limits the vitest step to 1.5 times its planned makespan, never under the 900 s it had before, and to 1800 s when nothing was planned, so job 1267's 982 s plan and job 6960's 2405 s plan on the 2 workers it was granted get room to finish", () => {
    expect(vitestStep("982000").limit).toBe(1473);
    expect(vitestStep("40000").limit).toBe(900);
    expect(vitestStep("2405000").limit).toBe(3608);
    expect(vitestStep(undefined).limit).toBe(1800);
    expect(vitestStep("982000").args).toEqual(["scripts/test-cache.ts"]);
  });

  it("runs a part granted too little for its floor at the floor, saying so with the memory the floor needs, and the mac seed holds 2 workers in its share of the reservation", () => {
    expect(fitted(modelOf("mac"), 11, 8462)).toBeGreaterThanOrEqual(2);
    const short = granted(
      "mac",
      modelOf("mac"),
      fitted(modelOf("mac"), 11, 5000),
      5000,
    );
    expect(short.workers).toBe(2);
    expect(short.note).toMatch(
      /^2 workers \(floor\) need ~\d+ MB against a grant of 5000 MB, since .*900 s step limit/,
    );
    expect(granted("mac", modelOf("mac"), 6, 8000)).toEqual({
      workers: 6,
      note: "6 Vitest workers",
    });
  });
});

const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-fast-plan-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function part(
  testCache: string,
  env: Record<string, string>,
): { output: string; report: string } {
  const root = mkdtempSync(path.join(scratch, "part-"));
  mkdirSync(path.join(root, "scripts"));
  writeFileSync(path.join(root, "scripts", "test-cache.ts"), testCache);
  writeFileSync(
    path.join(root, "scripts", "fast.ts"),
    'console.log("ran with", process.env.NATIVIUM_TEST_WORKERS, "workers, planned", process.env.NATIVIUM_FAST_PLANNED_MS ?? "none");\n',
  );
  const report = path.join(root, "report");
  writeFileSync(report, "");
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "fast-plan.ts")],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !/^NATIVIUM_(?:FAST_|JOB_|SCHEDULER_CLASS$)/.test(key),
          ),
        ),
        NATIVIUM_FAST_PART: "mac",
        NATIVIUM_JOB_REPORT: report,
        NATIVIUM_JOB_MEMORY_MB: "20000",
        ...env,
      },
    },
  );
  return { output: stdout + stderr, report: readFileSync(report, "utf8") };
}

const PLANS_TWO = 'console.log("test cache plan: [5000,5000]");\n';

describe("a fast part", () => {
  const COLD = `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 5000)));\n`;
  const SMALL = {
    NATIVIUM_SCHEDULER_CLASS: "gate",
    NATIVIUM_JOB_WORKERS: "4",
    NATIVIUM_JOB_FIT: "base=2000 worker=500",
    NATIVIUM_JOB_MEMORY_MB: "4000",
  };

  it("reports its plan, then runs the workers and memory the scheduler regrants from it when the worker advertises a regrant, so a cold part after a warm one isn't held to the warm count", () => {
    const regrant = path.join(
      mkdtempSync(path.join(scratch, "regrant-")),
      "regrant",
    );
    writeFileSync(regrant, "memory=9000 workers=12\n");
    const { output, report } = part(COLD, {
      ...SMALL,
      NATIVIUM_JOB_REGRANT: regrant,
    });
    expect(output).toContain("ran with 12 workers");
    expect(output).toMatch(
      /^fast: 9000 MB for the mac part: 12 Vitest workers/m,
    );
    expect(output).toContain("regranted 9000 MB and 12 workers from its plan");
    expect(report).toMatch(
      /^plan=\[5000,.*\]\nregrant=9000 MB 12 workers\nworkers=12\n$/,
    );
    const unadvertised = part(COLD, SMALL);
    expect(unadvertised.output).toContain("ran with 4 workers");
    expect(unadvertised.output).not.toContain("regrant");
    expect(unadvertised.report).not.toContain("regrant");
  });

  it("names an advertised regrant that never came in its output and its report, and runs on its first grant", () => {
    const regrant = path.join(
      mkdtempSync(path.join(scratch, "regrant-")),
      "regrant",
    );
    const { output, report } = part(COLD, {
      ...SMALL,
      NATIVIUM_JOB_REGRANT: regrant,
      NATIVIUM_JOB_REGRANT_WAIT_MS: "300",
    });
    expect(output).toContain("ran with 4 workers");
    expect(output).toContain(
      `fast: the scheduler advertised a regrant at ${regrant} but wrote none in 0.3 s, so the part runs on its first grant of 4000 MB`,
    );
    expect(report).toContain("regrant=missing after 0.3 s\n");
  });

  it("hands the vitest step its planned makespan on the workers it runs, and nothing when the test cache couldn't plan, and prints the limit that sets", () => {
    const two = part(PLANS_TWO, { NATIVIUM_JOB_WORKERS: "6" }).output;
    expect(two).toContain("ran with 2 workers, planned 5000");
    expect(two).toMatch(/^fast: .*, vitest limit 900 s,/m);
    const long = part(
      `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 300_000)));\n`,
      { NATIVIUM_JOB_WORKERS: "3" },
    ).output;
    expect(long).toContain(
      `ran with 3 workers, planned ${makespan(repeated(300_000, 200), 3)}`,
    );
    expect(long).toMatch(/^fast: .*, vitest limit 30150 s,/m);
    const none = part(
      'console.error("no plan"); process.exit(1);\n',
      {},
    ).output;
    expect(none).toContain("planned none");
    expect(none).toMatch(/^fast: .*, vitest limit 1800 s,/m);
  });

  it("plans inside the part and runs the fewer of its plan, the scheduler's workers, and what its grant holds, reporting the count it used", () => {
    const inPart = part(PLANS_TWO, { NATIVIUM_JOB_WORKERS: "6" });
    expect(inPart.output).toMatch(/^fast plan: 2 workers/m);
    expect(inPart.output).toContain("ran with 2 workers");
    expect(inPart.report).toBe("plan=[5000,5000]\nworkers=2\n");
    const capped = part(
      `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 5000)));\n`,
      { NATIVIUM_JOB_WORKERS: "3" },
    );
    expect(capped.output).toContain("ran with 3 workers");
    expect(capped.report).toMatch(/^plan=\[5000,.*\]\nworkers=3\n$/);
    const held = part(
      `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 5000)));\n`,
      {
        NATIVIUM_JOB_WORKERS: "9",
        NATIVIUM_JOB_MEMORY_MB: String(need(modelOf("mac"), 4)),
      },
    );
    expect(held.output).toContain("ran with 4 workers");
    expect(held.report).toMatch(/^plan=\[5000,.*\]\nworkers=4\n$/);
  });

  it("runs a gate part or an agent's fast job on every worker it was given that shortens its wall time, within what its grant holds, and the control whose agent job plans on its own runs on 2", () => {
    const files = `console.log("test cache plan: " + JSON.stringify([53000, 38000, 36000, 21000, 20000, ...Array.from({ length: 16 }, () => 3000)]));\n`;
    const gate = part(files, {
      NATIVIUM_SCHEDULER_CLASS: "gate",
      NATIVIUM_JOB_WORKERS: "8",
      NATIVIUM_JOB_MEMORY_MB: String(need(modelOf("mac"), 8)),
    });
    const used = Number(/ran with (\d+) workers/.exec(gate.output)?.[1]);
    expect(used).toBeGreaterThan(2);
    expect(gate.report).toBe(
      `plan=[53000,38000,36000,21000,20000,${"3000,".repeat(15)}3000]\nworkers=${used}\n`,
    );
    const agent = part(files, {
      NATIVIUM_SCHEDULER_CLASS: "fast",
      NATIVIUM_JOB_WORKERS: "8",
      NATIVIUM_JOB_MEMORY_MB: String(need(modelOf("mac"), 8)),
    });
    expect(agent.output).toContain(`ran with ${used} workers`);
    const own = part(files, {
      NATIVIUM_SCHEDULER_CLASS: "fast",
      NATIVIUM_SCHEDULER_PLANT: "fast-own-plan",
      NATIVIUM_JOB_WORKERS: "8",
      NATIVIUM_JOB_MEMORY_MB: String(need(modelOf("mac"), 8)),
    });
    expect(own.output).toContain("ran with 2 workers");
    const held = part(files, {
      NATIVIUM_SCHEDULER_CLASS: "gate",
      NATIVIUM_JOB_WORKERS: "8",
      NATIVIUM_JOB_MEMORY_MB: String(need(modelOf("mac"), 3)),
    });
    expect(held.output).toContain("ran with 3 workers");
  });

  it("sizes its workers by the scheduler's measured fit when the job carries one, and by its seed when the job carries none or says seed", () => {
    expect(modelOf("linux", "base=2000 worker=600")).toEqual({
      base: 2000,
      worker: 600,
    });
    expect(fitted(modelOf("linux", "base=2000 worker=600"), 12, 9320)).toBe(12);
    expect(fitted(modelOf("linux", "seed"), 12, 9320)).toBe(4);
    expect(fitted(modelOf("linux"), 12, 9320)).toBe(4);
    const files = `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 12 }, () => 20000)));\n`;
    const gate = {
      NATIVIUM_FAST_PART: "linux",
      NATIVIUM_SCHEDULER_CLASS: "gate",
      NATIVIUM_JOB_WORKERS: "12",
      NATIVIUM_JOB_MEMORY_MB: "9320",
    };
    const measured = part(files, {
      ...gate,
      NATIVIUM_JOB_FIT: "base=2000 worker=600",
    });
    expect(
      Number(/ran with (\d+) workers/.exec(measured.output)?.[1]),
      measured.output,
    ).toBeGreaterThan(4);
    expect(measured.output).toContain(
      "memory per worker from the scheduler's fit, 2000 MB + 600 MB a worker",
    );
    const seeded = part(files, gate);
    expect(seeded.output).toContain("ran with 4 workers");
    expect(seeded.output).toContain(
      "memory per worker from the seed, 4360 MB + 1060 MB a worker",
    );
  });

  it("plans for a cold part, at its ceiling of workers, when the test cache can't plan", () => {
    const { output } = part(
      'console.error("file:///x/scripts/binding.ts:12\\n  throw new Error(\\n  ^\\n\\nError: no prebuilt core\\n    at x"); process.exit(1);\n',
      {},
    );
    const workers = ceiling("mac", os.availableParallelism());
    expect(output).toContain(`ran with ${workers} workers`);
    expect(output).toContain(
      `fast plan: ${workers} workers, ${need(modelOf("mac"), workers)} MB, as for a cold part, since the test cache couldn't plan: Error: no prebuilt core`,
    );
  });
});
