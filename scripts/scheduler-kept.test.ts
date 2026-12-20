import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

type Kept = {
  keep: number;
  device: string | null;
  refusal: string | null;
  canary: number | null;
};

function kept(plant: string): Kept {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-kept-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, 'done', 'muktedir', ?, ?, ?, 0, ?, ?, ?, ?)");
    for (let index = 0; index < 20; index++) {
      const workers = index % 2 === 0 ? 6 : 10;
      insert.run(JSON.stringify({ class: "gate", label: "fast linux", memory: 9000 }), now, now, now + 1000, Math.round(1916 + 619 * workers), workers, workers, null);
    }
    for (let index = 0; index < 6; index++)
      insert.run(JSON.stringify({ class: "fast", label: "fast linux", memory: 9000 }), now, now, now + 1000, 12457, 10, 10, JSON.stringify(Array.from({ length: 40 }, () => 30000)));
    const job = (id, cls, state, memory, extra = {}) => ({
      id, class: cls, label: cls + " " + id, state, dims: {}, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "muktedir", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now, started: state === "queued" ? null : now, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const at = (capacity) => {
      const fields = { name: "muktedir", capacity, parts: [{ "fast linux": 9000 }], optional: [], floor: 6000, devices: { "sn-android": { platform: "android", count: 1 } } };
      return {
        host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, quarantined: {}, slots: 3, level: 100, seen: now,
        lends: true, disk: null, diskFloor: 0, footprints: {}, ...fields, ...book.reserve(fields),
      };
    };
    const worker = at(19500);
    const device = ledger.blocker(job(1070, "device", "queued", 7300), worker, [], now);
    const reserved = job(1044, "background", "queued", 8000, { submitted: now - 1000000 });
    const canary = job(1092, "background", "queued", 100, { canary: true, wait: 300 });
    const picked = ledger.pick([reserved, canary], worker, [job(900, "device", "running", 12000)], now);
    process.stdout.write(JSON.stringify({ keep: worker.fastKeep, device, refusal: ledger.keptRefusal(at(14000)), canary: picked?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Kept;
}

describe("the memory kept for a fast job", () => {
  it("is the fast job's floor, which leaves an idle host room for its largest device job, and the controls that keep the estimate or count only the room outside the lent reservation block it", ({
    expect,
  }) => {
    const ok = kept("");
    expect(ok.keep).toBeLessThan(19_500 - 7300);
    expect(ok.device).toBeNull();
    for (const plant of ["kept-estimate", "kept-beside-reservation"])
      expect(kept(plant).device).toMatch(
        /^muktedir: 7300 MB beside 0 MB would leave less than the \d+ MB kept for a fast job's floor/,
      );
  });

  it("refuses a host whose kept floor leaves less than its largest device job, naming the numbers, and the control that skips the check accepts it", ({
    expect,
  }) => {
    expect(kept("").refusal).toMatch(
      /^muktedir: the \d+ MB kept for a fast job's floor would leave \d+ MB of the 14000 MB agents may use there, .*less than its largest device job's 7300 MB$/,
    );
    expect(kept("no-kept-refusal").refusal).toBeNull();
  });

  it("starts a deploy canary beside a reservation another job holds, and the control that holds canaries to reservations leaves it queued", ({
    expect,
  }) => {
    expect(kept("").canary).toBe(1092);
    expect(kept("canary-honors-reservation").canary).toBeNull();
  });
});
