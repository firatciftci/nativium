import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

type Planned = {
  workers: number | null;
  want: number;
  source: string;
  estimate: number;
  wants: Record<string, number>;
};

function planned(
  plant: string,
  samples: Array<[number, number, number]>,
  asked: number | null = null,
  files: number | null = null,
): Planned {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-fit-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, killed) VALUES (?, 'done', 'muktedir', ?, ?, ?, 0, ?, ?, ?, ?)");
    for (const [workers, peak, killed] of ${JSON.stringify(samples)})
      insert.run(JSON.stringify({ class: killed === 1 ? "fast" : "gate", label: "fast linux", memory: 9000, workers: ${JSON.stringify(asked)} }), now, now, now + 1000, peak, workers, workers, killed);
    const fields = { name: "muktedir", capacity: 40000, parts: [{ "fast linux": 9000 }], optional: [], floor: 0, devices: {} };
    const worker = {
      host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, quarantined: {}, slots: 4, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, ...fields, ...book.reserve(fields),
    };
    const job = {
      id: 99, class: "fast", label: "fast linux", state: "queued", dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 30000, declared: 30000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: null, attempt: 0, workers: 13, fitted: true, skipped: [], submitted: now, started: null, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: null, given: null, preempted: null, lost: null, disk: null,
      plan: ${files == null ? "null" : `Array.from({ length: ${files} }, () => 1000)`},
    };
    process.stdout.write(JSON.stringify({ workers: ledger.workersFor(job, worker, 30000), want: ledger.wantOf({ ...job, workers: 10 }, worker), source: worker.reserveSource, estimate: worker.estimates["fast linux"], wants: Object.fromEntries(${JSON.stringify(samples)}.map(([workers]) => [workers, ledger.wantOf({ ...job, workers }, worker)])) }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Planned;
}

const ONE_WIDTH = Array.from({ length: 20 }, (): [number, number, number] => [
  11, 9000, 0,
]);
const TODAY: Array<[number, number, number]> = [
  [12, 15_540, 1],
  [12, 14_534, 0],
  [12, 15_470, 1],
  [12, 12_545, 0],
  [11, 13_186, 0],
  [11, 8640, 0],
  [11, 11_213, 1],
  [12, 15_564, 1],
  [9, 7817, 0],
  [11, 8711, 0],
  [6, 9959, 0],
  [6, 7704, 0],
  [8, 8013, 0],
  [4, 7166, 0],
  [6, 6366, 0],
  [5, 5479, 0],
  [18, 17_738, 0],
  [5, 6041, 0],
  [3, 6999, 0],
  [15, 8903, 0],
];

const TWO_WIDTHS = Array.from(
  { length: 20 },
  (_, index): [number, number, number] =>
    index % 2 === 0 ? [6, 6000, 0] : [10, 9000, 0],
);

function below(plant: string): Array<string> {
  const { wants } = planned(plant, TODAY);
  return TODAY.filter(([workers, peak]) => (wants[workers] ?? 0) < peak).map(
    ([workers, peak]) => `${peak} MB at W = ${workers}`,
  );
}

describe("a fast part's fit", () => {
  it("plans no fast job past the widest worker count it sampled, stepping one below it while every sample shares one count so the next fills the slope, with the cost the largest peak per worker, and the control that extrapolates plans the job's full count", ({
    expect,
  }) => {
    const kept = planned("", ONE_WIDTH);
    expect(kept.workers).toBe(10);
    expect(kept.source).toContain(
      "all at one W, so its cost is the largest peak per worker",
    );
    expect(planned("", TWO_WIDTHS).workers).toBe(10);
    expect(planned("fit-extrapolates", ONE_WIDTH).workers).toBe(13);
  });

  it("raises its label's next grant above the peak of a job killed at its cap, for that worker count and above, and the control that ignores the kill grants the fit's own estimate", ({
    expect,
  }) => {
    const killed: Array<[number, number, number]> = [
      [10, 14_000, 1],
      ...TWO_WIDTHS.slice(1),
    ];
    const kept = planned("", killed);
    expect(kept.want).toBeGreaterThan(14_000 * 1.1);
    expect(kept.source).toContain(
      "above the 14000 MB peak of a job killed at W = 10",
    );
    expect(planned("kill-ignored", killed).want).toBeLessThan(14_000 * 1.1);
  });

  it("covers its highest sample at each sample's worker count, so replaying muktedir's fast linux parts of 2026-12-20 finds no grant below a peak it observed, and the control that plans the mean line grants below several", ({
    expect,
  }) => {
    expect(below("")).toEqual([]);
    expect(below("fit-mean").length).toBeGreaterThan(1);
  });

  it("never grants a part more workers than the files its plan runs, and the control that ignores the plan grants its fit's widest count", ({
    expect,
  }) => {
    expect(planned("", TWO_WIDTHS, null, 4).workers).toBe(4);
    expect(planned("workers-past-files", TWO_WIDTHS, null, 4).workers).toBe(10);
  });

  it("names the job whose peak sets its tail in the reservation's source", ({
    expect,
  }) => {
    expect(planned("", TODAY).source).toMatch(
      /\+ the \d+ MB job \d+, its highest sample, sits above that line/,
    );
  });

  it("estimates a gate part at the worker count it asks for, not its widest sample, and the control that estimates at the widest sample reserves more", ({
    expect,
  }) => {
    const kept = planned("", TWO_WIDTHS, 8);
    expect(kept.source).toContain("at W = 8, from 20 samples up to W = 10");
    expect(kept.estimate).toBeLessThan(
      planned("estimate-at-widest", TWO_WIDTHS, 8).estimate,
    );
  });
});
