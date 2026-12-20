import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function picked(plant: string, live: number | null): number | null {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, state, memory, extra = {}) => ({
      id, class: "background", label: "job " + id, state, dims: { os: "linux" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 3600, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, queued: null, live: null, ...extra,
    });
    const worker = {
      name: "muktedir", host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 5, capacity: 24392, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {},
      floors: {}, fastKeep: 0, fits: {}, gateSlots: 0, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, lends: false, footprints: {}, cores: {},
    };
    const running = [job(1802, "running", 7000, { live: ${JSON.stringify(live)} })];
    const chosen = ledger.pick([job(1813, "queued", 10000)], worker, running, now);
    process.stdout.write(JSON.stringify(chosen?.id ?? null));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as number | null;
}

describe("a running job sampled above its grant", () => {
  it("holds its live use in the books, as job 1802 held 19962 MB on a 7000 MB grant on muktedir, so a 10000 MB job that fits beside the grant but not beside the live use waits, one that fits beside a job sampled under its grant starts, and the control that counts the grant only starts it", ({
    expect,
  }) => {
    expect(picked("", 19_962)).toBeNull();
    expect(picked("", 5000)).toBe(1813);
    expect(picked("", null)).toBe(1813);
    expect(picked("grant-only", 19_962)).toBe(1813);
  });
});
