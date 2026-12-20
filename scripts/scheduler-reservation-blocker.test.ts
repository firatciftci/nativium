import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function picked(
  plant: string,
  waiting: { memory: number; checkout: string | null; devices: Array<string> },
): number | null {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, klass, state, memory, extra = {}) => ({
      id, class: klass, label: "job " + id, state, dims: { os: "linux" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 3600, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now - 240000, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, queued: null, live: null, ...extra,
    });
    const worker = {
      name: "muktedir", host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {},
      devices: { "sn-android": { platform: "android", count: 1 } }, quarantined: {},
      slots: 5, capacity: 24392, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {},
      floors: {}, fastKeep: 0, fits: {}, gateSlots: 0, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, lends: false, footprints: {}, cores: {},
    };
    const running = [job(1850, "device", "running", 7300, { checkout: "devx-4b-device", devices: ["sn-android"] })];
    const queued = [
      job(1853, "device", "queued", ${waiting.memory}, { checkout: ${JSON.stringify(waiting.checkout)}, devices: ${JSON.stringify(waiting.devices)}, submitted: now - 20 * 60000 }),
      job(1874, "background", "queued", 6000),
    ];
    process.stdout.write(JSON.stringify(ledger.pick(queued, worker, running, now)?.id ?? null));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as number | null;
}

const BUSY_CHECKOUT = { memory: 7300, checkout: "devx-4b-device", devices: [] };
const LEASED_DEVICE = { memory: 7300, checkout: null, devices: ["sn-android"] };
const NO_ROOM = { memory: 20_000, checkout: null, devices: [] };

describe("a job queued past half its wait", () => {
  it("reserves the host's next slot and memory only while it waits on memory or a slot, so on muktedir a background job starts beside job 1853 waiting on a leased device, still waits behind a job that doesn't fit, and the control that reserves for any blocker holds the host idle for 1853; 1853 waiting on its busy checkout now starts itself in a sibling checkout", ({
    expect,
  }) => {
    expect(picked("", LEASED_DEVICE)).toBe(1874);
    expect(picked("", NO_ROOM)).toBeNull();
    expect(picked("", BUSY_CHECKOUT)).toBe(1853);
    expect(picked("reserve-any-blocker", LEASED_DEVICE)).toBeNull();
  });
});
