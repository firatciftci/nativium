import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { mustStart } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  didHappen,
  here,
  mayRunOut,
  reached,
  within,
} from "./scheduler-fixture.ts";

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
      fits: { "fast mac": { base: 1632 / 1.1, cost: 732 / 1.1, widest: 11, count: 20, widths: 2, killed: null, tail: 0, tailJob: null } }, gateSlots: 1, reserve: 5437, reserveSource: "",
      disk: null, diskFloor: 0, lends: false, footprints: {}, cores: {},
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

function startedPair(plant: string): {
  grants: Array<number>;
  blocked: string | null;
} {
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
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0,
      fits: { "fast linux": { base: 2758, cost: 717.5, widest: 10, count: 20, widths: 2, killed: null, tail: 0, tailJob: null } }, gateSlots: 1, reserve: 2900, reserveSource: "",
      disk: null, diskFloor: 0, lends: true, footprints: {}, cores: {},
    };
    const plan = [100000, ...Array.from({ length: 38 }, () => 10000)];
    const fast = (id) => job(id, "fast", "fast linux", "queued", 10928, { submitted: now - 100000 + id, workers: 10, plan });
    const running = [job(1, "background", "other", "running", 2900)];
    const queued = [fast(1042), fast(1046)];
    const grants = [];
    for (;;) {
      const picked = ledger.pick(queued.filter(({ id }) => !running.some((other) => other.id === id)), worker, running, now);
      if (picked == null) break;
      const grant = ledger.grantOf(picked, worker, running);
      grants.push(grant);
      running.push({ ...picked, state: "running", worker: "muktedir", granted: grant });
    }
    const left = queued.find(({ id }) => !running.some((other) => other.id === id));
    const blocked = left == null ? null : ledger.blocker(left, worker, running, now);
    process.stdout.write(JSON.stringify({ grants, blocked }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { grants: Array<number>; blocked: string | null };
}

function passingReserved(plant: string): {
  first: number | null;
  grant: number;
  next: number | null;
} {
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
      fits: { "fast mac": { base: 1632 / 1.1, cost: 732 / 1.1, widest: 11, count: 20, widths: 2, killed: null, tail: 0, tailJob: null } }, gateSlots: 2, reserve: 5437, reserveSource: "",
      disk: null, diskFloor: 0, lends: false, footprints: {}, cores: {},
    };
    const reserved = job(901, "background", "speed r1 mac 1", "queued", 8000, { submitted: now - 1000000 });
    const fast = job(982, "fast", "fast mac", "queued", 14622, { submitted: now - 1000, declared: 10345, workers: 11, plan: [100000, ...Array.from({ length: 11 }, () => 40000)] });
    const holder = job(950, "background", "other", "running", 1000);
    const first = ledger.pick([reserved, fast], worker, [holder], now);
    const grant = ledger.grantOf(fast, worker, [holder], ledger.reservedOn([reserved, fast], worker, [holder], now));
    const running = { ...fast, state: "running", worker: "karger", attempt: 1, started: now, granted: grant };
    const next = ledger.pick([reserved], worker, [running], now);
    process.stdout.write(JSON.stringify({ first: first?.id ?? null, grant, next: next?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { first: number | null; grant: number; next: number | null };
}

async function boundAfterHolderEnds(
  plant: string,
): Promise<{ before: string; after: string; state: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000, slots: 3 });
  const submit = (
    klass: string,
    memory: number,
    limit: number,
    rest: Array<string>,
  ) =>
    scheduler.run([
      "--class",
      klass,
      "--mem",
      String(memory),
      "--limit",
      String(limit),
      ...rest,
    ]);
  const long = submit("fast", 400, 500, ["--", "sleep", "17"]);
  const short = submit("fast", 400, 420, ["--", "sleep", "60"]);
  await reached(
    () =>
      long.output().includes("started on") &&
      short.output().includes("started on"),
    10_000,
    long.output,
  );
  const reserved = submit("background", 700, 60, [
    "--wait",
    "600",
    "--",
    "true",
  ]);
  await reached(
    () => /scheduler: job \d+ /.test(reserved.output()),
    10_000,
    reserved.output,
  );
  const id = /scheduler: job (\d+) /.exec(reserved.output())?.[1];
  const until = (): string => {
    const line =
      scheduler
        .status()
        .split("\n")
        .find((text) => text.startsWith(`job ${id} `)) ?? "";
    return /at most until (\d{4}-[\d-]+T[\d:.]+Z)/.exec(line)?.[1] ?? "";
  };
  await reached(
    () => until() !== "",
    25_000,
    () => scheduler.status(),
  );
  await reached(() => long.child.exitCode == null, 0, long.output);
  const before = until();
  await within(long, 25_000);
  await reached(() => long.child.exitCode === 0, 1000, long.output);
  await mayRunOut(
    "the reservation must not move when the long job ends",
    didHappen(() => until() !== before || until() === "", 2000),
  );
  const after = until();
  const state =
    scheduler
      .status()
      .split("\n")
      .find((text) => text.startsWith(`job ${id} `))
      ?.split(" ", 3)[2] ?? "";
  for (const run of [short, reserved]) run.child.kill("SIGKILL");
  scheduler.stop();
  return { before, after, state };
}

function reservedBound(plant: string): number | null {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, state, submitted, started) => ({
      id, class: cls, label: cls, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 1000, declared: 1000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted, started, exit: null, uploaded: 0, size: 0, cpu: 0, granted: null, given: null, preempted: null, lost: null, disk: null,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0,
      fits: {}, gateSlots: 2, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, footprints: {}, cores: {},
    };
    const reserved = { ...job(901, "background", "queued", now - 2000000, null), wait: 3600 };
    const before = job(950, "fast", "running", now - 1700000, now - 1690000);
    const passed = job(988, "fast", "running", now - 60000, now - 60000);
    const held = ledger.reservedUntil(reserved, [worker], [reserved, before, passed], now);
    process.stdout.write(JSON.stringify(held == null ? null : Math.round((held.until - now) / 1000)));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_PLANT: plant,
        NATIVIUM_SCHEDULER_SCALE: "1",
      },
    }),
  ) as number | null;
}

function gateHolds(plant: string): Array<boolean> {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, state, memory, extra = {}) => ({
      id, class: cls, label: cls, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, workers: null, fitted: true, skipped: [],
      submitted: now - 1000000, started: state === "queued" ? null : now - 60000, exit: null, uploaded: 0, size: 0, cpu: 0,
      granted: state === "queued" ? null : memory, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0,
      fits: {}, gateSlots: 2, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, footprints: {}, cores: {},
    };
    const waiting = job(901, "background", "queued", 8000);
    const holds = (running) => ledger.doesGateHold(waiting, worker, running, now);
    process.stdout.write(JSON.stringify([
      holds([job(950, "gate", "running", 15000)]),
      holds([job(951, "gate", "running", 15000, { canary: true })]),
      holds([job(952, "gate", "running", 2000), job(953, "fast", "running", 15000)]),
      ledger.doesGateHold(
        job(902, "background", "queued", 15000),
        { ...worker, reserve: 8000, lends: true },
        [
          job(954, "gate", "running", 2000),
          job(955, "gate", "queued", 8000),
          job(956, "fast", "running", 1000),
        ],
        now,
      ),
    ]));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_PLANT: plant,
        NATIVIUM_SCHEDULER_SCALE: "1",
      },
    }),
  ) as Array<boolean>;
}

function isReservedBesideOtherHost(plant: string): boolean {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, state, extra) => ({
      id, class: "device", label: "phone", state, dims: {}, devices: ["phone"], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 1000, declared: 1000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: null, attempt: 0, workers: null, fitted: true, skipped: [], submitted: now - 1000000, started: null, exit: null,
      uploaded: 0, size: 0, cpu: 0, granted: null, given: null, preempted: null, lost: null, disk: null, ...extra,
    });
    const host = (name) => ({
      name, host: name, remote: "", cpus: 12, dims: {}, toolchain: {}, devices: { phone: { platform: "android", count: 1 } }, quarantined: {},
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0,
      fits: {}, gateSlots: 0, reserve: 0, reserveSource: "", lends: true, disk: null, diskFloor: 0, footprints: {}, cores: {},
    });
    const waiting = job(2, "queued", {});
    const elsewhere = job(1, "running", { worker: "second", started: now - 60000, granted: 1000 });
    process.stdout.write(JSON.stringify(ledger.reservedUntil(waiting, [host("first"), host("second")], [elsewhere, waiting], now) != null));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_PLANT: plant,
        NATIVIUM_SCHEDULER_SCALE: "1",
      },
    }),
  ) as boolean;
}

async function recordedPlans(plant: string): Promise<Array<unknown>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  for (const value of ["[30000,12000.4]", "not json"]) {
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      `echo started; echo 'plan=${value}' > "$NATIVIUM_JOB_REPORT"`,
    ]);
    await reached(() => run.child.exitCode === 0, 20_000, run.output);
    mustStart(run.output());
  }
  scheduler.stop();
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"));
  const rows = db.prepare("SELECT plan FROM jobs ORDER BY id").all();
  db.close();
  return rows.map(({ plan }) => plan);
}

describe("the scheduler", () => {
  it("keeps a reserved job's bound when the job it waited behind ends and a shorter holder remains, so its deadline never shrinks, and the control that recomputes it each time moves it earlier", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      boundAfterHolderEnds(""),
      boundAfterHolderEnds("bound-shrinks"),
    ]);
    expect(kept.before).not.toBe("");
    expect(kept.state).toBe("queued");
    expect(kept.after).toBe(kept.before);
    expect(planted.before).not.toBe("");
    expect(planted.state).toBe("queued");
    expect(planted.after).not.toBe("");
    expect(planted.after < planted.before).toBe(true);
  });

  it("fixes a reserved job's bound when it takes the reservation, so a job that passes it later doesn't move the bound, and the control that counts later jobs lets the bound slide", ({
    expect,
  }) => {
    expect(reservedBound("")).toBe(170);
    expect(reservedBound("reserved-slides")).toBe(1600);
  });

  it("extends a reserved job's bound only for a gate that holds the room the job needs, the lent room a queued gate takes back beside a running one included, not for a deploy canary or a gate the job would still be blocked without, and the controls that count every gate, or ignore the room taken back, each get it wrong", ({
    expect,
  }) => {
    expect(gateHolds("")).toEqual([true, false, false, true]);
    expect(gateHolds("any-gate-extends")).toEqual([true, true, true, true]);
    expect(gateHolds("unlent-uncredited")).toEqual([true, false, false, false]);
  });

  it("finds a reserved job's bound from its own host's jobs, so a job holding a device of the same name on another host doesn't take it out of the line, and the control that counts every host's jobs loses the bound", ({
    expect,
  }) => {
    expect(isReservedBesideOtherHost("")).toBe(true);
    expect(isReservedBesideOtherHost("line-from-every-host")).toBe(false);
  });

  it("lets a fast job pass a reserved job only on memory that leaves the reserved job's request free, so the reserved job starts when its slot frees, and the control that ignores the reservation grants the fast job its knee past it and starves the reserved job", ({
    expect,
  }) => {
    expect(passingReserved("")).toEqual({ first: 982, grant: 5563, next: 901 });
    expect(passingReserved("fast-ignores-reservation")).toEqual({
      first: 982,
      grant: 6756,
      next: null,
    });
  });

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

  it("grants a fast job the memory for the fewest workers that plan within 1.1 times its makespan at the full estimate, so two fast jobs start together on room that holds one at its estimate, and the control that grants the most that fits starts one", ({
    expect,
  }) => {
    expect(startedPair("")).toEqual({ grants: [6981, 6981], blocked: null });
    const planted = startedPair("fast-most-that-fits");
    expect(planted.grants).toEqual([10_928]);
    expect(planted.blocked).toMatch(/muktedir: 6191 MB doesn't fit/);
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
