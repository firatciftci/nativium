import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function held(plant: string): {
  small: string | null;
  big: string | null;
  source: string;
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-disk-floor-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, disk) VALUES (?, 'done', 'w1', ?, ?, ?, 0, 100, ?)");
    for (let index = 0; index < 5; index++) {
      insert.run(JSON.stringify({ class: "background", label: "big", memory: 100 }), now, now, now + 1000, 60000);
      insert.run(JSON.stringify({ class: "background", label: "small", memory: 100 }), now, now, now + 1000, 2000);
    }
    const fields = { name: "w1", slots: 4, disk: { free: 20000, total: 100000 } };
    const worker = {
      host: "w1-host", remote: "", cpus: 12, dims: {}, toolchain: {}, devices: {}, quarantined: {}, capacity: 8000, level: 100, seen: now,
      parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0, fits: {}, gateSlots: 0, reserve: 0, reserveSource: "",
      lends: true, ...fields, ...book.diskOf(fields),
    };
    const job = (label) => ({
      id: 9, class: "background", label, state: "queued", dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 100, declared: 100, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: null, attempt: 0, workers: null, fitted: true, skipped: [], submitted: now, started: null, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: null, given: null, preempted: null, lost: null, disk: null,
    });
    process.stdout.write(JSON.stringify({ small: ledger.blocker(job("small"), worker, [], now), big: ledger.blocker(job("big"), worker, [], now), source: worker.diskSource }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { small: string | null; big: string | null; source: string };
}

describe("an agent job's disk floor", () => {
  it("is the job's own checkout growth plus the margin, clamped to a quarter of the disk with a problem in its source, so a small job runs where a large one waits, and the control that multiplies the largest growth by the slots holds both", ({
    expect,
  }) => {
    const kept = held("");
    expect(kept.small).toBeNull();
    expect(kept.big).toContain("below the 25.0 GB agent floor");
    expect(kept.source).toContain(
      "problem: clamped to 25000 MB, a quarter of the disk",
    );
    const planted = held("slots-disk-floor");
    expect(planted.small).toContain("of disk is free");
    expect(planted.big).toContain("of disk is free");
  });
});
