import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function kept(plant: string): { slots: number; blocked: string | null } {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-gate-slots-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used) VALUES (?, 'done', 'karger', ?, ?, ?, 0, ?, ?, ?)");
    for (let index = 0; index < 8; index++) {
      insert.run(JSON.stringify({ class: "gate", label: "fast mac", memory: 4000 }), now, now, now + 1000, 3500, 4, 4);
      insert.run(JSON.stringify({ class: "gate", label: "deploy canary gate", memory: 50, canary: true }), now, now, now + 1000, 2, null, null);
      insert.run(JSON.stringify({ class: "gate", label: "speed probe", memory: 900 }), now, now, now + 1000, 800, null, null);
    }
    const fields = { name: "karger", capacity: 20000, parts: [{ "fast mac": 4000 }], optional: [], floor: 8000, devices: {} };
    const worker = {
      host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, quarantined: {}, slots: 4, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
    };
    const job = (id, state) => ({
      id, class: "background", label: "agent " + id, state, dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 1000, declared: 1000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : 1000, given: null, preempted: null, lost: null, disk: null,
    });
    const blocked = ledger.blocker(job(3, "queued"), worker, [job(1, "running")], now);
    process.stdout.write(JSON.stringify({ slots: worker.gateSlots, blocked }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { slots: number; blocked: string | null };
}

function reservations(plant: string): {
  agentHost: { estimates: Record<string, number>; reserve: number };
  gateHost: { estimates: Record<string, number>; reserve: number };
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-allowlist-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak) VALUES (?, 'done', ?, ?, ?, ?, 0, ?)");
    for (let index = 0; index < 20; index++) {
      insert.run(JSON.stringify({ class: "gate", label: "new probe", memory: 3000 }), "karger", now, now, now + 1000, 2800);
      insert.run(JSON.stringify({ class: "gate", label: ledger.BATCH, memory: 300 }), "serok-gate", now, now, now + 1000, 250);
    }
    const reserved = (fields) => {
      const { estimates, reserve } = book.reserve({ optional: [], floor: 0, devices: {}, ...fields });
      return { estimates, reserve };
    };
    process.stdout.write(JSON.stringify({
      agentHost: reserved({ name: "karger", capacity: 20000, parts: [] }),
      gateHost: reserved({ name: "serok-gate", capacity: 4000, parts: [{ [ledger.BATCH]: 300 }] }),
    }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as ReturnType<typeof reservations>;
}

describe("the slots kept for a gate's parts", () => {
  it("reserve only for the labels a worker declares as gate parts, so a new gate-class label with 20 measured peaks gets no reservation while the gate batch declared on the role=gate worker keeps its own, and the control that reserves any label with enough peaks reserves the new one", ({
    expect,
  }) => {
    const kept = reservations("");
    expect(kept.agentHost.estimates["new probe"]).toBeUndefined();
    expect(kept.agentHost.reserve).toBe(0);
    expect(kept.gateHost.estimates["gate batch"]).toBeGreaterThan(0);
    expect(kept.gateHost.reserve).toBeGreaterThan(0);
    const planted = reservations("measured-groups");
    expect(planted.agentHost.estimates["new probe"]).toBeGreaterThan(0);
    expect(planted.agentHost.reserve).toBeGreaterThan(0);
  });

  it("count only the parts the worker declares, not a deploy's canary gate job or any other gate-class label that ran often, so an agent takes a slot either would have kept, and the control that counts every measured gate label as a part keeps both", ({
    expect,
  }) => {
    expect(kept("")).toEqual({ slots: 1, blocked: null });
    const planted = kept("measured-groups");
    expect(planted.slots).toBe(3);
    expect(planted.blocked).toMatch(
      /karger: 1 of its 2 agent slots are taken by job 1 .*, and the last is kept for fast jobs/,
    );
  });
});
