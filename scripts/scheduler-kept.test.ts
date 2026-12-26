import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { cluster, here, reached, within } from "./scheduler-fixture.ts";

type Kept = {
  keep: number;
  device: string | null;
  refusal: string | null;
  clamp: string | null;
  clampedDevice: string | null;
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
        lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
      };
    };
    const worker = at(19500);
    const device = ledger.blocker(job(1070, "device", "queued", 7300), worker, [], now);
    const reserved = job(1044, "background", "queued", 8000, { submitted: now - 1000000 });
    const canary = job(1092, "background", "queued", 100, { canary: true, wait: 300 });
    const picked = ledger.pick([reserved, canary], worker, [job(900, "device", "running", 12000)], now);
    process.stdout.write(JSON.stringify({ keep: worker.fastKeep, device, refusal: ledger.keptRefusal(at(14000)), clamp: ledger.keptClamp(at(14000)), clampedDevice: ledger.blocker(job(1071, "device", "queued", 7300), at(14000), [], now), canary: picked?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Kept;
}

function nextFast(plant: string): {
  keep: number;
  floor: number;
  idle: number;
  tight: number;
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-next-fast-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, 'done', 'muktedir', ?, ?, ?, 0, ?, ?, ?, ?)");
    const spec = (cls) => JSON.stringify({ class: cls, label: "fast linux", memory: 24392, workers: 23, fitted: false, dims: {}, devices: [], command: ["true"], env: {}, skipped: [] });
    for (let index = 0; index < 20; index++) {
      const workers = [6, 8, 10, 12, 14][index % 5];
      insert.run(spec("gate"), now, now, now + 1000, Math.round(4145 + 529 * workers + (index === 7 ? 5071 : 0)), workers, workers, null);
    }
    for (const [workers, files] of [[12, 318], [8, 189], [8, 25], [8, 189], [8, 61], [8, 189]])
      insert.run(spec("fast"), now, now, now + 1000, Math.round(4145 + 529 * workers), workers, workers, JSON.stringify(Array.from({ length: files }, (_, index) => (index === 0 ? 60000 : 3000))));
    book.db.prepare("INSERT INTO jobs (spec, state, submitted) VALUES (?, 'queued', ?)").run(spec("fast"), now);
    const fields = { name: "muktedir", capacity: 24392, parts: [{ "fast linux": 9000 }], optional: [], floor: 6000, devices: {} };
    const worker = {
      host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, quarantined: {}, slots: 5, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
    };
    const next = book.live().find((job) => job.state === "queued");
    const held = worker.capacity - worker.fastKeep;
    const holder = { ...next, id: 900, class: "background", label: "holder", state: "running", worker: "muktedir", attempt: 1, started: now, granted: held, memory: held, declared: held, plan: null, workers: null };
    process.stdout.write(JSON.stringify({ keep: worker.fastKeep, floor: ledger.fastFloor(next, worker), idle: ledger.grantOf(next, worker, []), tight: ledger.grantOf(next, worker, [holder]) }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { keep: number; floor: number; idle: number; tight: number };
}

function aged(
  plant: string,
  hoursAgo = 0,
): {
  fresh: string | null;
  aged: string | null;
  note: string | null;
  keep: number;
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-aged-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const ended = now - ${hoursAgo * 3_600_000};
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, 'done', 'muktedir', ?, ?, ?, 0, ?, ?, ?, ?)");
    for (let index = 0; index < 6; index++)
      insert.run(JSON.stringify({ class: "fast", label: "fast linux", memory: 16000 }), ended - 1000, ended - 1000, ended, 15037, 10, 10, null);
    const fields = { name: "muktedir", capacity: 24392, parts: [], optional: [], floor: 0, devices: { "sn-android": { platform: "android", count: 1 } } };
    const worker = {
      host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, quarantined: {}, slots: 5, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields), fastIdle: false,
    };
    const job = (submitted) => ({
      id: 2300, class: "device", label: "sn-android apps", state: "queued", dims: {}, devices: ["sn-android"], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 7983, declared: 7983, command: ["true"], env: {}, nice: 0, wait: 3600,
      worker: null, attempt: 0, workers: null, fitted: true, skipped: [], submitted, started: null, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: null, given: null, preempted: null, lost: null, disk: null,
    });
    process.stdout.write(JSON.stringify({
      fresh: ledger.blocker(job(now - 60000), worker, [], now),
      aged: ledger.blocker(job(now - 6 * 60000), worker, [], now),
      note: ledger.keepOutgrown(job(now), [worker]),
      keep: worker.fastKeep,
    }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as {
    fresh: string | null;
    aged: string | null;
    note: string | null;
    keep: number;
  };
}

async function registered(
  plant: string,
): Promise<{ status: string; worker: string; big: string }> {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-clamp-"));
  const seed = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const insert = book.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used, plan) VALUES (?, 'done', 'w1', ?, ?, ?, 0, ?, ?, ?, ?)");
    for (let index = 0; index < 20; index++) {
      const workers = index % 2 === 0 ? 6 : 10;
      insert.run(JSON.stringify({ class: "gate", label: "fast linux", memory: 9000 }), now, now, now + 1000, Math.round(1916 + 619 * workers), workers, workers, null);
    }
    for (let index = 0; index < 6; index++)
      insert.run(JSON.stringify({ class: "fast", label: "fast linux", memory: 9000 }), now, now, now + 1000, 12457, 10, 10, JSON.stringify(Array.from({ length: 40 }, () => 30000)));
    book.db.close();`;
  execFileSync(process.execPath, ["--input-type=module", "-e", seed]);
  const scheduler = await cluster(plant, { state });
  await scheduler.worker("w1", {
    memory: 14_000,
    parts: "fast linux=9000",
    devices: "sn-android=android:1",
    isRefused: plant === "unclamped-kept",
  });
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  await reached(
    () => log().includes("refused") || scheduler.status().includes("problem:"),
    10_000,
    log,
  );
  await delay(500);
  const worker = log();
  const big = scheduler.run([
    "--class",
    "background",
    "--mem",
    "9000",
    "--wait",
    "200",
    "--",
    "echo",
    "ran",
  ]);
  await within(big, 20_000);
  return { status: scheduler.status(), worker, big: big.output() };
}

function takenFrom(
  parts: Array<Record<string, number>>,
  optional: Array<string>,
): { reserve: number; victims: Array<number> } {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-slot-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const fields = { name: "serok-build", capacity: 11000, parts: ${JSON.stringify(parts)}, optional: ${JSON.stringify(optional)}, floor: 0, devices: {} };
    const worker = {
      host: "serok", remote: "", cpus: 12, dims: { os: "darwin", role: "build" }, toolchain: {}, quarantined: {}, slots: 1, level: 100, seen: now,
      lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {}, ...fields, ...book.reserve(fields),
    };
    const job = (id, extra) => ({
      id, dims: { role: "build" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, command: ["true"], env: {}, nice: 0, wait: 1800, workers: null, fitted: true, skipped: [],
      exit: null, uploaded: 0, size: 0, cpu: 0, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const lane = job(1, { class: "background", label: "lane compile-hosts", state: "running", worker: "serok-build", attempt: 1, memory: 5000, declared: 5000, granted: 5000, submitted: now - 90000, started: now - 60000 });
    const gate = job(2, { class: "gate", label: "compile-hosts ios android", state: "queued", worker: null, attempt: 0, memory: 8000, declared: 8000, granted: null, submitted: now, started: null });
    const { victims } = ledger.decide(worker, [lane, gate], now, { isDrained: false });
    process.stdout.write(JSON.stringify({ reserve: worker.reserve, victims: victims.map(({ id }) => id) }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
    }),
  ) as { reserve: number; victims: Array<number> };
}

describe("the memory kept for a fast job", () => {
  it("starts a reserved job that would not fit beside the kept floor, since a reservation outranks the floor and data never denies a job, and the control that lets the floor hold a reserved job keeps it waiting until its bound", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      registered(""),
      registered("kept-holds-reserved"),
    ]);
    expect(kept.big).toContain("started on w1-host");
    expect(kept.big).toMatch(/^ran$/m);
    expect(planted.big).not.toContain("started on w1-host");
    expect(planted.big).toMatch(
      /without starting: .* kept for a fast job's floor/,
    );
  });

  it("lets a host whose samples raise its kept floor past its device room register, and status names the clamp, while the control that keeps the floor unclamped refuses the host", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      registered(""),
      registered("unclamped-kept"),
    ]);
    expect(kept.worker).not.toContain("refused");
    expect(kept.status).toMatch(/worker w1 on w1-host: online/);
    expect(kept.status).toMatch(
      /problem: w1-host: the \d+ MB its fast jobs' samples ask to keep for a fast job's floor is clamped to 6700 MB/,
    );
    expect(kept.big).toContain("started on w1-host");
    expect(kept.big).toMatch(/^ran$/m);
    expect(planted.worker).toMatch(
      /refused: w1-host: the \d+ MB kept for a fast job's floor would leave \d+ MB of the 14000 MB/,
    );
  });

  it("is the fast job's floor, which leaves an idle host room for its largest device job, and the controls that keep the estimate or count only the room outside the lent reservation block it", ({
    expect,
  }) => {
    const ok = kept("");
    expect(ok.keep).toBeLessThan(19_500 - 7300);
    expect(ok.device).toBeNull();
    for (const plant of [
      "kept-estimate,unclamped-kept",
      "kept-beside-reservation,unclamped-kept",
    ])
      expect(kept(plant).device).toMatch(
        /^muktedir: 7300 MB beside 0 MB would leave less than the \d+ MB kept for a fast job's floor/,
      );
  });

  it("clamps a kept floor its samples raise past what leaves room for the largest device job, naming the clamp, never refuses the host, and the control that keeps the floor unclamped refuses the host as the 10:28 outage did", ({
    expect,
  }) => {
    const ok = kept("");
    expect(ok.refusal).toBeNull();
    expect(ok.clamp).toMatch(
      /^muktedir: the \d+ MB its fast jobs' samples ask to keep for a fast job's floor is clamped to 6700 MB, so the 14000 MB agents may use there, .*still holds its largest device job's 7300 MB$/,
    );
    expect(ok.clampedDevice).toBeNull();
    const planted = kept("unclamped-kept");
    expect(planted.refusal).toMatch(
      /^muktedir: the \d+ MB kept for a fast job's floor would leave \d+ MB of the 14000 MB agents may use there, .*less than its largest device job's 7300 MB$/,
    );
    expect(planted.clamp).toBeNull();
  });

  it("keeps what the host's next fast part would be granted, the floor the grant itself takes from that part's measured size, plan, and workers, so the grant beside exactly the kept room equals the kept floor, where muktedir kept 16622 MB, the fit's need at its widest 17 workers, for a part whose floor is 12920 MB, and the control that keeps the need at the widest keeps more than the grant", ({
    expect,
  }) => {
    const kept = nextFast("");
    expect(kept.floor).toBe(kept.keep);
    expect(kept.idle).toBe(kept.keep);
    expect(kept.tight).toBe(kept.keep);
    const planted = nextFast("kept-at-widest");
    expect(planted.tight).toBe(kept.keep);
    expect(planted.keep).toBeGreaterThan(planted.tight);
  });

  it("stops holding a job on the fast keep once it has been queued 5 min, so 4b's 7983 MB Android chain, which beside muktedir's 16541 MB keep needs more than its 24392 MB even on an empty host, starts after the bound, and status notes at submit that the keep holds it; the controls without aging hold it forever and submit it silently", ({
    expect,
  }) => {
    const kept = aged("");
    expect(kept.keep).toBe(16_541);
    expect(kept.fresh).toBe(
      "muktedir: 7983 MB beside 0 MB would leave less than the 16541 MB kept for a fast job's floor, of the 24392 MB agents may use there, its 24392 MB with the gate's 0 MB reservation lent, until it has been queued 5 min",
    );
    expect(kept.aged).toBeNull();
    expect(kept.note).toBe(
      "job 2300 needs 7983 MB on muktedir, which with the 16541 MB kept there for a fast job's floor is more than the 24392 MB agents may use, so the keep holds it until it has been queued 5 min, and then it starts once its own memory is free",
    );
    const planted = aged("no-keep-aging,silent-keep");
    expect(planted.aged).toMatch(
      /^muktedir: 7983 MB beside 0 MB would leave less than the 16541 MB kept/,
    );
    expect(planted.note).toBeNull();
  });

  it("keeps no memory for a fast job on a host whose last one ended more than 6 h ago, so a device job starts there at once, and keeps it while one ended within them", ({
    expect,
  }) => {
    const recent = aged("", 5);
    expect(recent.keep).toBe(16_541);
    expect(recent.fresh).toMatch(/kept for a fast job's floor/);
    const old = aged("", 7);
    expect(old.keep).toBe(0);
    expect(old.fresh).toBeNull();
  });

  it("starts a deploy canary beside a reservation another job holds, and the control that holds canaries to reservations leaves it queued", ({
    expect,
  }) => {
    expect(kept("").canary).toBe(1092);
    expect(kept("canary-honors-reservation").canary).toBeNull();
  });

  it("takes a one-slot build worker's slot from a lane for the gate's host build, while reserving nothing there, and the control without a gate part makes the gate wait for the lane", ({
    expect,
  }) => {
    expect(takenFrom([{ hosts: 8000 }], ["hosts"])).toEqual({
      reserve: 0,
      victims: [1],
    });
    expect(takenFrom([], []).victims).toEqual([]);
  });
});
