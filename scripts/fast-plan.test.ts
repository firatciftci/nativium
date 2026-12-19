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
  need,
  TARGET,
  workersFor,
} from "./fast-plan.ts";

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
    expect(need("mac", cold)).toBeGreaterThan(need("mac", 2));
  });

  it("takes the longest file as the floor when it alone passes the target, and never more workers than the host's cores allow", () => {
    expect(workersFor("linux", COLD_LINUX, 24)).toBe(8);
    expect(workersFor("linux", [200_000, 200_000, 200_000], 24)).toBe(3);
    expect(workersFor("mac", COLD_MAC, 4)).toBe(3);
    expect(workersFor("mac", COLD_MAC, 1)).toBe(2);
  });

  it("seeds each part's memory above every cold peak measured for it", () => {
    const peaks: Record<"mac" | "linux", Record<number, number>> = {
      mac: { 2: 6854, 4: 5223, 6: 9098, 8: 7470, 12: 10_562 },
      linux: { 3: 7528, 5: 7157, 6: 10_702 },
    };
    for (const [name, measured] of Object.entries(peaks))
      for (const [workers, peak] of Object.entries(measured))
        expect(
          need(name as "mac" | "linux", Number(workers)),
          `${name} on ${workers} workers`,
        ).toBeGreaterThanOrEqual(peak);
  });

  it("runs a part granted too little for its floor at the floor, saying so with the memory the floor needs, and the mac seed holds 2 workers in its share of the reservation", () => {
    expect(fitted("mac", 11, 8462)).toBeGreaterThanOrEqual(2);
    const short = granted("mac", fitted("mac", 11, 5000), 5000);
    expect(short.workers).toBe(2);
    expect(short.note).toMatch(
      /^2 workers \(floor\) need ~\d+ MB against a grant of 5000 MB, since .*900 s step limit/,
    );
    expect(granted("mac", 6, 8000)).toEqual({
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
    path.join(root, "scripts", "heavy.ts"),
    'console.log("ran with", process.env.NATIVIUM_TEST_WORKERS, "workers");\n',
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
            ([key]) => !/^NATIVIUM_(?:FAST_|JOB_)/.test(key),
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
  it("plans inside the part and runs the fewer of its plan, the scheduler's workers, and what its grant holds, reporting the count it used", () => {
    const inPart = part(PLANS_TWO, { NATIVIUM_JOB_WORKERS: "6" });
    expect(inPart.output).toMatch(/^fast plan: 2 workers/m);
    expect(inPart.output).toContain("ran with 2 workers");
    expect(inPart.report).toBe("workers=2\n");
    const capped = part(
      `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 5000)));\n`,
      { NATIVIUM_JOB_WORKERS: "3" },
    );
    expect(capped.output).toContain("ran with 3 workers");
    expect(capped.report).toBe("workers=3\n");
    const held = part(
      `console.log("test cache plan: " + JSON.stringify(Array.from({ length: 200 }, () => 5000)));\n`,
      {
        NATIVIUM_JOB_WORKERS: "9",
        NATIVIUM_JOB_MEMORY_MB: String(need("mac", 4)),
      },
    );
    expect(held.output).toContain("ran with 4 workers");
    expect(held.report).toBe("workers=4\n");
  });

  it("plans for a cold part, at its ceiling of workers, when the test cache can't plan", () => {
    const { output } = part(
      'console.error("Error: no prebuilt core"); process.exit(1);\n',
      {},
    );
    const workers = ceiling("mac", os.availableParallelism());
    expect(output).toContain(`ran with ${workers} workers`);
    expect(output).toContain(
      `fast plan: ${workers} workers, ${need("mac", workers)} MB, as for a cold part, since the test cache couldn't plan: Error: no prebuilt core`,
    );
  });
});
