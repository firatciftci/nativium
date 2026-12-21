import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

const GATES_TO_1838 = [
  [1838, 14, 9336, 50],
  [1820, 15, 14_431, 315],
  [1797, 15, 12_616, 315],
  [1779, 17, 14_250, 314],
  [1769, 17, 10_234, 57],
  [1756, 17, 10_259, 61],
  [1739, 17, 10_620, 55],
  [1731, 10, 9473, 25],
  [1722, 17, 11_289, 56],
  [1710, 17, 10_545, 61],
  [1701, 17, 10_938, 61],
  [1694, 17, 16_403, 308],
  [1679, 4, 6093, 308],
  [1661, 6, 6639, 25],
  [1654, 8, 6280, 30],
  [1645, 17, 14_135, 308],
  [1634, 15, 9324, 53],
  [1627, 17, 11_329, 58],
  [1606, 17, 9854, 52],
  [1588, 15, 8512, 51],
  [1495, 17, 11_508, 52],
  [1449, 10, 6549, 55],
  [1436, 10, 7647, 46],
  [1424, 13, 8712, 50],
  [1411, 12, 8614, 49],
  [1399, 12, 8469, 46],
  [1385, 17, 12_340, 48],
  [1373, 16, 12_564, 48],
  [1355, 15, 11_352, 47],
  [1340, 15, 9728, 47],
  [1318, 8, 9690, 302],
  [1308, 5, 5640, 46],
  [1295, 5, 5345, 48],
  [1284, 15, 15_146, 258],
  [1245, 15, 8903, 46],
  [1235, 18, 17_738, 257],
  [1228, 6, 6366, 23],
  [1211, 8, 8013, 20],
  [1190, 11, 8711, 46],
  [1149, 7, 5465, 23],
];

const JOB = `(id, klass, label, state, memory, extra = {}) => ({
  id, class: klass, label, state, dims: { os: "linux" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
  toolchain: {}, limit: 1800, memory, declared: memory, command: ["pnpm", "fast"], env: {}, nice: 0, wait: 1800,
  worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: 23, fitted: true, skipped: [],
  submitted: now - 60000, started: state === "queued" ? null : now - 400000, exit: null, uploaded: 0, size: 0, cpu: 0,
  granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, queued: null, live: null,
  plan: null, longest: null, ...extra,
})`;

function onMuktedir(plant: string): {
  estimate: number;
  picked: number | null;
  cold: number;
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-banded-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (id, spec, state, worker, attempt, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, ?, 'done', 'muktedir', 1, ?, ?, ?, 0, ?, ?, ?, ?)");
    for (const [id, workers, peak, files] of ${JSON.stringify(GATES_TO_1838)})
      insert.run(id, JSON.stringify({ class: "gate", label: "fast linux", memory: 17092, workers: 23 }), now, now, now + 1000, peak, workers, workers, JSON.stringify(Array.from({ length: files }, () => 7000)));
    const fields = { name: "muktedir", capacity: 24392, parts: [{ "fast linux": 9000 }], optional: [], floor: 0, devices: {} };
    const worker = {
      host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, quarantined: {}, slots: 5, gateSlots: 2, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
    };
    const job = ${JOB};
    const estimate = worker.estimates["fast linux"];
    const gate = job(1838, "gate", "fast linux", "queued", estimate);
    const agent = job(1816, "fast", "fast linux", "running", 9864, { longest: 600000 });
    const picked = ledger.pick([gate], worker, [agent], now)?.id ?? null;
    const red = job(1694, "gate", "fast linux", "running", estimate);
    const plan = [76000, ...Array.from({ length: 307 }, () => 7500)];
    const cold = ledger.regrantOf(red, plan, worker, [], [], now).memory;
    process.stdout.write(JSON.stringify({ estimate, picked, cold }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { estimate: number; picked: number | null; cold: number };
}

function onKarger(plant: string): {
  memory: number;
  workers: number;
  victims: Array<number>;
} {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = ${JOB};
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 5, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0,
      estimates: { "fast mac": 7898 }, floors: { "fast mac": 7180 }, fastKeep: 0,
      fits: { "fast mac": { base: 540, cost: 1257, tail: 3867, tailJob: 1492, widest: 5, count: 20, widths: 4, killed: null, bands: { coldFiles: 125, warmTail: 600 } } },
      gateSlots: 2, reserve: 7898, reserveSource: "", disk: null, diskFloor: 0, lends: true, footprints: {}, cores: {},
    };
    const gate = job(1865, "gate", "fast mac", "running", 7898, { workers: 11 });
    const others = [
      job(1851, "device", "sn-ios apps", "running", 6500),
      job(1870, "background", "flakes", "running", 4000),
    ];
    const queued = [job(1858, "device", "ios", "queued", 6650, { dims: { os: "darwin" } })];
    const plan = [52000, ...Array.from({ length: 165 }, () => 6000)];
    const found = ledger.regrantOf(gate, plan, worker, others, queued, now);
    process.stdout.write(JSON.stringify({ memory: found.memory, workers: found.workers, victims: found.victims.map(({ id }) => id) }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { memory: number; workers: number; victims: Array<number> };
}

describe("a gate part's tail by plan size", () => {
  it("admits a gate part at the warm band's floor, so gate 1838 starts beside agent 1816's 9864 MB, where the cold floor of job 1235's 5119 MB tail kept it waiting 640 s, and the control that admits at the cold floor keeps it waiting", ({
    expect,
  }) => {
    const kept = onMuktedir("");
    const planted = onMuktedir("admit-cold-floor");
    expect(kept.estimate).toBeLessThan(planted.estimate - 3000);
    expect(kept.picked).toBe(1838);
    expect(planted.picked).toBeNull();
  });

  it("regrants a cold part from its own plan's band, tail included, so red cold part 1694 gets at least its 16403 MB peak, and the control that regrants without the tail gives it less", ({
    expect,
  }) => {
    expect(onMuktedir("").cold).toBeGreaterThanOrEqual(16_403);
    expect(onMuktedir("regrant-without-tail").cold).toBeLessThan(16_403);
  });

  it("lets a cold part's regrant preempt agents past its reservation up to its band's need and step a worker past the widest it has seen, so Karger's cold mac part 1865, regranted 1 worker on 7898 MB beside queued agents, runs 6 workers, and the controls that cap the preemption at the reservation and the workers at the widest seen don't", ({
    expect,
  }) => {
    const kept = onKarger("");
    expect(kept.workers).toBe(6);
    expect(kept.victims.length).toBeGreaterThan(0);
    expect(kept.memory).toBeGreaterThan(7898);
    const capped = onKarger("preempt-within-reservation");
    expect(capped.victims).toEqual([]);
    expect(capped.workers).toBeLessThan(kept.workers);
    expect(onKarger("cap-at-widest").workers).toBe(5);
  });
});
