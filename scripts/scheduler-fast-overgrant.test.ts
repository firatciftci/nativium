import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

type Regrant = { memory: number; workers: number };

const FIT = { base: 3689, cost: 496 };

function line(workers: number): number {
  return Math.ceil(1.1 * (FIT.base + workers * FIT.cost));
}

function regranted(
  plant: string,
  {
    files,
    work,
    longest,
    beside,
    isGateQueued,
  }: {
    files: number;
    work: number;
    longest: number;
    beside: number;
    isGateQueued: boolean;
  },
): Regrant {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, klass, label, state, memory, extra = {}) => ({
      id, class: klass, label, state, dims: { os: "linux" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["pnpm", "fast"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: 23, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: state === "queued" ? null : 1, preempted: null, lost: null, disk: null, queued: null, live: null, plan: null, ...extra,
    });
    const worker = {
      name: "muktedir", host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 5, capacity: 24392, level: 100, seen: now, parts: [], optional: [], floor: 0,
      estimates: { "fast linux": 17242 }, floors: { "fast linux": 15675 }, fastKeep: 0,
      fits: { "fast linux": { base: ${FIT.base}, cost: ${FIT.cost}, tail: 5119, tailJob: 1235, widest: 17, count: 20, widths: 6, killed: null } },
      gateSlots: 2, reserve: 17092, reserveSource: "", disk: null, diskFloor: 0, lends: true, footprints: {}, cores: {},
    };
    const rest = (${work} - ${longest}) / (${files} - 1);
    const plan = [${longest}, ...Array.from({ length: ${files} - 1 }, () => rest)];
    const part = job(1816, "fast", "fast linux", "running", 6250);
    const others = ${beside} > 0 ? [job(1820, "background", "beside", "running", ${beside}, { workers: null })] : [];
    const queued = ${isGateQueued} ? [job(1838, "gate", "fast linux", "queued", 17242)] : [];
    const found = ledger.regrantOf(part, plan, worker, others, queued);
    process.stdout.write(JSON.stringify({ memory: found.memory, workers: found.workers }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Regrant;
}

const COLD_1816 = {
  files: 315,
  work: 2_363_000,
  longest: 76_000,
  beside: 17_092,
  isGateQueued: false,
};
const WARM_1822 = {
  files: 189,
  work: 920_000,
  longest: 36_000,
  beside: 17_092,
  isGateQueued: false,
};
const BESIDE_1838 = {
  files: 189,
  work: 920_000,
  longest: 36_000,
  beside: 0,
  isGateQueued: true,
};

describe("an agent fast part's regrant", () => {
  it("grants the fit line's base and per-worker cost for the workers the part will run, at least its 2-worker floor, so 1816 and 1822, regranted about 10 GB for 1 worker while Vitest ran 2 and peaked near 5 GB, get the memory of the workers they run, and the control that grants for the planned workers with the fit's tail gives them 1 worker and the tail's memory", ({
    expect,
  }) => {
    for (const replay of [COLD_1816, WARM_1822]) {
      const kept = regranted("", replay);
      expect(kept.workers).toBeGreaterThanOrEqual(2);
      expect(kept.memory).toBe(line(kept.workers));
      expect(kept.memory).toBeLessThanOrEqual(24_392 - replay.beside);
      const planted = regranted("grant-for-planned-workers", replay);
      expect(planted.workers).toBe(1);
      expect(planted.memory).toBeGreaterThan(line(2) + 4000);
    }
  });

  it("leaves a queued gate part its floor, so gate 1838, which waited 640 s behind agent parts' grants, starts beside the regranted part, and the control that regrants over the queued gate takes the room it needs", ({
    expect,
  }) => {
    const kept = regranted("", BESIDE_1838);
    expect(24_392 - kept.memory).toBeGreaterThanOrEqual(15_675);
    expect(kept.memory).toBe(line(kept.workers));
    const planted = regranted("regrant-over-queued-gate", BESIDE_1838);
    expect(24_392 - planted.memory).toBeLessThan(15_675);
  });
});
