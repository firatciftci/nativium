import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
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
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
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

type Granted = { id: number; peak: number; grant: number };

function replayed(plant: string): Array<Granted> {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const samples = ${readFileSync(path.join(import.meta.dirname, "scheduler-fit-karger.json"), "utf8")};
    const book = new ledger.Ledger(${JSON.stringify(mkdtempSync(path.join(os.tmpdir(), "scheduler-fit-")))});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (id, spec, state, worker, submitted, started, ended, exit, peak, given, used, killed) VALUES (?, ?, 'done', 'karger', ?, ?, ?, 0, ?, ?, ?, ?)");
    const fields = { name: "karger", capacity: 20000, parts: [{ "fast mac": 9000 }], optional: [], floor: 0, devices: {} };
    const granted = [];
    for (const [id, workers, peak, killed, minutes] of samples) {
      const worker = {
        host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, quarantined: {}, slots: 4, level: 100, seen: now,
        lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
      };
      if (worker.fits["fast mac"] != null) {
        const job = {
          id, class: "fast", label: "fast mac", state: "queued", dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
          toolchain: {}, limit: 1800, memory: 9000, declared: 9000, command: ["true"], env: {}, nice: 0, wait: 1800,
          worker: null, attempt: 0, workers, fitted: true, skipped: [], submitted: now, started: null, exit: null, uploaded: 0, size: 0, cpu: 0,
          granted: null, given: null, preempted: null, lost: null, disk: null, plan: null,
        };
        granted.push({ id, peak, grant: ledger.wantOf(job, worker) });
      }
      insert.run(id, JSON.stringify({ class: "fast", label: "fast mac", memory: 9000 }), now, now, now + minutes * 60000, peak, workers, workers, killed);
    }
    process.stdout.write(JSON.stringify(granted));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Array<Granted>;
}

function shortOf(grants: Array<Granted>): Array<string> {
  return grants
    .filter(({ peak, grant }) => grant < peak / 1.25)
    .map(
      ({ id, peak, grant }) => `job ${id}: ${grant} MB for a ${peak} MB peak`,
    );
}

function medianRatio(grants: Array<Granted>): number {
  const ratios = grants
    .map(({ peak, grant }) => grant / peak)
    .toSorted((a, b) => a - b);
  return ratios[Math.floor(ratios.length / 2)] ?? 0;
}

function gateEstimate(
  plant: string,
  gates: number,
  plan: Array<number>,
): number {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-fit-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, killed, plan) VALUES (?, 'done', 'karger', ?, ?, ?, 0, ?, ?, ?, 0, ?)");
    const spec = (klass) => JSON.stringify({ class: klass, label: "fast mac", memory: 9000, workers: 10 });
    for (let index = 0; index < 20; index++) insert.run(spec("fast"), now, now, now + 1000, index % 2 === 0 ? 9000 : 7000, 2 + (index % 3), 2 + (index % 3), null);
    for (let index = 0; index < ${gates}; index++) insert.run(spec("gate"), now, now, now + 1000, 2400 + 700 * (3 + (index % 3)), 3 + (index % 3), 3 + (index % 3), index === ${gates} - 1 ? ${JSON.stringify(JSON.stringify(plan))} : null);
    const fields = { name: "karger", capacity: 20000, parts: [{ "fast mac": 9000 }], optional: [], floor: 0, devices: {} };
    process.stdout.write(JSON.stringify(book.reserve(fields).estimates["fast mac"]));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as number;
}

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

  it("grants each of Karger's fast mac parts of 2026-12-20 at least its peak over 1.25 when replayed in order, 1241, 1249, 1275, and 1492 among them, since its tail is the highest excess over the line in 7 days rather than in the last 20 samples, at a median grant under twice the peak, and the control that keeps the last 20 grants 1492 and others short", ({
    expect,
  }) => {
    const kept = replayed("");
    const replays = kept.filter(({ id }) =>
      [1241, 1249, 1275, 1492].includes(id),
    );
    expect(replays).toHaveLength(4);
    expect(shortOf(kept)).toEqual([]);
    const median = medianRatio(kept);
    expect(median, `median grant ${median.toFixed(2)} × peak`).toBeLessThan(2);
    const planted = shortOf(replayed("pooled-20"));
    expect(planted).toContain("job 1492: 5470 MB for a 7996 MB peak");
    expect(planted.length).toBeGreaterThan(1);
  });

  it("sizes a gate part's estimate from gate samples alone at its last gate plan's critical-path workers, so agent runs' heavier peaks and a widest sample the plan doesn't use hold nothing back, falls back to the pooled fit under 10 gate samples, and the controls that size at the widest sample and from the pooled fit reserve more", ({
    expect,
  }) => {
    const plan = [26_000, 25_000, 24_000, 11_000];
    const kept = gateEstimate("", 12, plan);
    expect(kept).toBeLessThan(1.1 * (2400 + 700 * 4) + 1000);
    expect(gateEstimate("reserve-at-widest", 12, plan)).toBeGreaterThan(kept);
    expect(gateEstimate("pooled-gate-tail", 12, plan)).toBeGreaterThan(kept);
    expect(gateEstimate("", 9, plan)).toBe(
      gateEstimate("pooled-gate-tail", 9, plan),
    );
    expect(gateEstimate("", 9, plan)).toBeGreaterThan(kept);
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
      /\+ the \d+ MB job \d+, the highest of its last 7 days, sits above that line/,
    );
  });

  it("estimates a gate part at the worker count it asks for, not its widest sample, and the control that estimates at the widest sample reserves more", ({
    expect,
  }) => {
    const kept = planned("", TWO_WIDTHS, 8);
    expect(kept.source).toContain(
      "at W = 8, from 20 gate samples up to W = 10",
    );
    expect(kept.estimate).toBeLessThan(
      planned("estimate-at-widest", TWO_WIDTHS, 8).estimate,
    );
  });
});
