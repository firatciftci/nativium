import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function picked(plant: string): { beside: number | null; idle: number | null } {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, label, state, memory, extra = {}) => ({
      id, class: cls, label, state, dims: { os: "linux" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const worker = {
      name: "muktedir", host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 3, capacity: 19500, level: 100, seen: now, parts: [{ "fast linux": 9000 }], optional: [], floor: 6000, estimates: { "fast linux": 9808 },
      floors: {}, fastKeep: 0, fits: { "fast linux": { base: 2107.74 / 1.1, cost: 680.77 / 1.1, widest: 10, count: 20, widths: 2, killed: null, tail: 0, tailJob: null } }, gateSlots: 1,
      reserve: 9808, reserveSource: "", disk: null, diskFloor: 0, lends: true, footprints: {},
    };
    const plan = Array.from({ length: 40 }, () => 30000);
    const fast = (id, submitted, extra = {}) =>
      job(id, "fast", "fast linux", "queued", 9808, { submitted: now - submitted, workers: 10, plan, ...extra });
    const queued = [fast(1042, 300000, { preempted: now - 60000 }), fast(1046, 280000), fast(1049, 270000)];
    const beside = ledger.pick(queued, worker, [job(1040, "background", "other", "running", 5000)], now);
    const idle = ledger.pick(queued, worker, [], now);
    process.stdout.write(JSON.stringify({ beside: beside?.id ?? null, idle: idle?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { beside: number | null; idle: number | null };
}

describe("a job barred from borrowing after a preemption", () => {
  it("keeps its place: no job submitted after it borrows the gate's reservation while it waits, so it starts first, and the control that lets later jobs borrow starts one ahead of it", ({
    expect,
  }) => {
    expect(picked("")).toEqual({ beside: null, idle: 1042 });
    expect(picked("borrow-ahead-of-barred").beside).toBe(1046);
  });
});
