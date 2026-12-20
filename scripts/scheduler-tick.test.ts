import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";

const here = path.join(import.meta.dirname, "scheduler");

const JOBS = 15_000;

function tickMs(plant: string): number {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-tick-"));
  const code = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const ledger = new Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = ledger.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, granted, given, used, cpu, disk) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const kinds = [
      ["gate", "fast mac", "karger"], ["gate", "fast linux", "muktedir"], ["gate", "hosts", "karger"],
      ["fast", "fast mac", "karger"], ["fast", "fast linux", "muktedir"], ["gate", "gate batch", "serok-gate"],
      ["device", "ios", "karger"], ["device", "android", "muktedir"],
    ];
    ledger.db.exec("BEGIN");
    for (let index = 0; index < ${JOBS}; index++) {
      const [klass, base, worker] = index % 5 === 0 ? ["background", "sweep " + (index % 300), index % 2 === 0 ? "karger" : "muktedir"] : kinds[index % kinds.length];
      const workers = 2 + (index % 12);
      const spec = { class: klass, label: base, memory: 6000, workers, devices: [], dims: {}, toolchain: {}, limit: 1800, wait: 1800, command: ["true"] };
      const ended = now - (${JOBS} - index) * 60_000;
      insert.run(JSON.stringify(spec), "done", worker, ended - 400_000, ended - 300_000, ended, 0, 3000 + 700 * workers + (index % 7) * 100, 9000, workers, workers, 100, 500);
    }
    for (let index = 0; index < 10; index++)
      insert.run(JSON.stringify({ class: index % 2 === 0 ? "fast" : "background", label: index % 2 === 0 ? "fast mac" : "sweep " + index, memory: 6000, devices: [], dims: {}, toolchain: {}, limit: 1800, wait: 1800, command: ["true"] }), "queued", null, now, null, null, null, 0, null, null, null, 0, null);
    ledger.db.exec("COMMIT");
    const worker = ledger.db.prepare("INSERT INTO workers (name, host, remote, cpus, dims, toolchain, devices, quarantined, slots, capacity, parts, optional, floor, level, seen) VALUES (?, ?, '', 10, ?, '{}', '{}', '{}', ?, ?, ?, '[]', 0, 100, ?)");
    worker.run("karger", "karger", JSON.stringify({ os: "darwin" }), 4, 20000, JSON.stringify([{ "fast mac": 9000 }, { hosts: 4000 }]), now);
    worker.run("muktedir", "muktedir", JSON.stringify({ os: "linux" }), 3, 19500, JSON.stringify([{ "fast linux": 12000 }]), now);
    worker.run("serok-gate", "serok", JSON.stringify({ os: "darwin", role: "gate" }), 1, 24576, JSON.stringify([{ "gate batch": 300 }]), now);
    const runs = [];
    for (let round = 0; round < 5; round++) {
      const started = performance.now();
      ledger.workers();
      ledger.live();
      ledger.live();
      runs.push(performance.now() - started);
    }
    process.stdout.write(String(Math.min(...runs)));`;
  return Number(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  );
}

describe("the coordinator's tick", () => {
  it("reads the ledger in well under 100 ms on a ledger ten times today's size, since its history queries go through indexes and stop at their limits, and the control without the indexes scans every row and goes past the bound", ({
    expect,
  }) => {
    const kept = tickMs("");
    const planted = tickMs("unindexed");
    expect(kept).toBeLessThan(50);
    expect(planted).toBeGreaterThan(50);
  }, 120_000);
});
