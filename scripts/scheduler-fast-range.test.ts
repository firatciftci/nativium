import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { cluster, here, within } from "./scheduler-fixture.ts";

function admittedBeside(
  plant: string,
  free: number,
): { blocked: string | null; grant: number; workers: number | null } {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, label, state, memory, extra = {}) => ({
      id, class: cls, label, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: null, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0,
      fits: { "fast mac": { base: 1632 / 1.1, cost: 732 / 1.1, widest: 4, count: 20 } }, gateSlots: 1, reserve: 5437, reserveSource: "",
      disk: null, diskFloor: 0, lends: false, footprints: {},
    };
    const fast = job(887, "fast", "fast mac", "queued", 14622, { declared: 10345, workers: 11, plan: Array.from({ length: 40 }, () => 30000) });
    const running = [job(882, "device", "ios", "running", 14563 - ${free})];
    const blocked = ledger.blocker(fast, worker, running, now);
    const grant = ledger.grantOf(fast, worker, running);
    process.stdout.write(JSON.stringify({ blocked, grant, workers: ledger.workersFor(fast, worker, grant) }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { blocked: string | null; grant: number; workers: number | null };
}

async function recordedPlans(plant: string): Promise<Array<unknown>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  for (const value of ["[30000,12000.4]", "not json"]) {
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      `echo 'plan=${value}' > "$NATIVIUM_JOB_REPORT"`,
    ]);
    await within(run.done, 20_000);
  }
  scheduler.stop();
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"));
  const rows = db.prepare("SELECT plan FROM jobs ORDER BY id").all();
  db.close();
  return rows.map(({ plan }) => plan);
}

describe("the scheduler", () => {
  it("starts a fast job at once on the workers that fit beside a device job when they plan within 1.25 times its makespan at the full estimate, holds it below that floor, and the control that admits only at the estimate holds it", ({
    expect,
  }) => {
    const kept = admittedBeside("", 8114);
    expect(kept.blocked).toBeNull();
    expect(kept.grant).toBe(8114);
    expect(kept.workers).toBe(8);
    expect(admittedBeside("", 7000).blocked).toMatch(
      /karger: 7488 MB doesn't fit beside 7563 of 14563 MB/,
    );
    expect(admittedBeside("fast-full-estimate", 8114).blocked).toMatch(
      /karger: 14563 MB doesn't fit beside 6449 of 14563 MB/,
    );
  });

  it("records the per-file durations a fast job's plan writes as plan=[...] to NATIVIUM_JOB_REPORT, ignores one that isn't a list, and the control that never reads them records none", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      recordedPlans(""),
      recordedPlans("no-plan"),
    ]);
    expect(kept).toEqual(["[30000,12000]", null]);
    expect(planted).toEqual([null, null]);
  });
});
