import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

type Placed = {
  picked: number | null;
  checkouts: Array<string | null>;
  stored: string | null;
};

function placed(plant: string): Placed {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-sibling-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, state, checkout) => ({
      id, class: "device", label: "sn-ios webrtc", state, dims: { os: "darwin" }, devices: [], checkout, commit: "c", tree: null, staged: null,
      toolchain: {}, limit: 1200, memory: 6471, declared: 6471, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : 6471, given: null, preempted: null, lost: null, disk: null, queued: null, live: null,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 10, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 5, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {},
      floors: {}, fastKeep: 0, fits: {}, gateSlots: 0, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, lends: false, footprints: {}, cores: {},
    };
    const running = [job(1799, "running", "devx-4b-device")];
    const picked = ledger.pick([job(1800, "queued", "devx-4b-device")], worker, running, now);
    const second = { ...job(1800, "running", "devx-4b-device.2") };
    const checkouts = [
      ledger.checkoutFor(job(1800, "queued", "devx-4b-device"), running),
      ledger.checkoutFor(job(1801, "queued", "devx-4b-device"), [...running, second]),
      ledger.checkoutFor(job(1801, "queued", "devx-4b-device.2"), running),
      ledger.checkoutFor(job(1802, "queued", "other"), running),
    ];
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const id = book.submit({ label: "sn-ios webrtc", class: "device", dims: {}, devices: [], checkout: "devx-4b-device", commit: null, tree: null, staged: null, toolchain: {}, limit: 1200, memory: 100, workers: null, command: ["true"], env: {}, nice: 0, wait: 1800, origin: null, fitted: true, skipped: [] }, now);
    book.assign(id, "karger", now, 100, null, "devx-4b-device.2");
    process.stdout.write(JSON.stringify({ picked: picked?.id ?? null, checkouts, stored: book.job(id)?.checkout ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Placed;
}

describe("a job whose checkout is in use on a host", () => {
  it("runs there in the first free sibling checkout instead of waiting, as Karger's device jobs 1800 and 1801 waited 26 minutes with four slots empty behind 1799 in devx-4b-device, and the control that keeps one job to a checkout leaves it queued", ({
    expect,
  }) => {
    const kept = placed("");
    expect(kept.picked).toBe(1800);
    expect(kept.checkouts).toEqual([
      "devx-4b-device.2",
      "devx-4b-device.3",
      "devx-4b-device.2",
      "other",
    ]);
    expect(kept.stored).toBe("devx-4b-device.2");
    expect(placed("one-checkout").picked).toBeNull();
  });
});
