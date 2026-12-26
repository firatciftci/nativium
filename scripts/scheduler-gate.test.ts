import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { placed } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  here,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function order(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { slots: 1 });
  const file = path.join(scheduler.root, "order");
  const release = path.join(scheduler.root, "release");
  const blocker = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; while [ ! -e ${release} ]; do sleep 0.1; done`,
  ]);
  await reached(
    () => blocker.output().includes("started\n"),
    60_000,
    blocker.output,
  );
  const background = scheduler.run([
    "--class",
    "background",
    "--",
    "sh",
    "-c",
    `echo background >> ${file}`,
  ]);
  await reached(
    () => scheduler.status().includes(" queued "),
    60_000,
    () => scheduler.status(),
  );
  const gate = scheduler.run(
    ["--class", "gate", "--", "sh", "-c", `echo gate >> ${file}`],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(
    () => scheduler.status().split(" queued ").length > 2,
    60_000,
    () => scheduler.status(),
  );
  writeFileSync(release, "");
  await Promise.all([blocker.done, background.done, gate.done]);
  scheduler.stop();
  return readFileSync(file, "utf8");
}

function pickedOnKarger(plant: string): {
  order: Array<number>;
  picked: number | null;
} {
  const code = `
    const { byRank, pick } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = (id, cls, label, minutesAgo, state = "queued") => ({
      id, class: cls, label, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 900, memory: 3000, declared: 3000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1,
      submitted: now - minutesAgo * 60000, started: state === "queued" ? null : now - minutesAgo * 60000,
      exit: null, uploaded: 0, size: 0, cpu: 0,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 4, capacity: 20000, level: 100, seen: now, parts: [], optional: [], floor: 8000, estimates: { "fast mac": 4000 }, floors: {}, fastKeep: 0, fits: {}, gateSlots: 2, reserve: 12000, reserveSource: "",
    };
    const queued = [job(155, "device", "ios", 15), job(156, "device", "ios", 14), job(171, "gate", "fast mac", 0)];
    const running = [job(167, "fast", "speed", 7, "running"), job(168, "background", "loop", 7, "running")];
    const picked = pick(queued, worker, running, now);
    process.stdout.write(JSON.stringify({ order: queued.toSorted(byRank(now)).map(({ id }) => id), picked: picked?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { order: Array<number>; picked: number | null };
}

type Queued =
  | [number, string, string, number]
  | [number, string, string, number, number, string?];

function amongCode({
  slots,
  gateSlots,
  running,
  queued,
  worker = {},
}: {
  slots: number;
  gateSlots: number;
  running: Array<Queued>;
  queued: Array<Queued>;
  worker?: Record<string, unknown>;
}): string {
  return `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = ([id, cls, agent, minutesAgo, memory = 1000, label = cls], state) => ({
      id, class: cls, label, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 900, memory, declared: memory, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1,
      submitted: now - minutesAgo * 60000, started: state === "queued" ? null : now - minutesAgo * 60000,
      exit: null, uploaded: 0, size: 0, cpu: 0, origin: { host: "serok", user: "u", pid: id, agent }, skipped: [], fitted: true,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: ${slots}, capacity: 40000, level: 100, seen: now, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0, fits: {}, gateSlots: ${gateSlots}, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, cores: {},
      ...${JSON.stringify(worker)},
    };
    const queued = ${JSON.stringify(queued)}.map((entry) => job(entry, "queued"));
    const running = ${JSON.stringify(running)}.map((entry) => job(entry, "running"));`;
}

function regrantOf1679(plant: string): Record<string, unknown> {
  const own = `[1000${",100".repeat(307)}]`;
  const last = `[1000${",208".repeat(24)}]`;
  const setup = amongCode({
    slots: 5,
    gateSlots: 1,
    running: [
      [1672, "fast", "speed", 5, 6250, "fast linux"],
      [1677, "background", "scheduler", 5, 6000, "sched-coexist-d"],
    ],
    queued: [],
    worker: {
      name: "muktedir",
      host: "muktedir",
      capacity: 24_392,
      reserve: 7490,
      estimates: { "fast linux": 7490 },
      fits: {
        "fast linux": {
          base: 3911,
          cost: 483,
          widest: 17,
          count: 20,
          widths: 5,
          killed: null,
          tail: 0,
          tailJob: null,
        },
      },
    },
  });
  return among(
    plant,
    `${setup}
    const part = Object.assign(job([1679, "gate", "gate", 1, 7490, "fast linux"], "running"), { granted: 12142, given: 4, workers: 23, plan: ${last} });
    process.stdout.write(JSON.stringify(ledger.regrantOf(part, ${own}, worker, running, queued)));`,
  );
}

function regrantOf2040(plant: string): {
  regrant: { memory: number; workers: number };
  gateSized: { memory: number; workers: number };
} {
  const pooled = {
    base: 3116,
    cost: 474,
    tail: 5841,
    tailJob: 763,
    bands: { coldFiles: 125, warmTail: 3759 },
    widest: 4,
    count: 20,
    widths: 3,
    killed: null,
  };
  const gate = {
    base: 509,
    cost: 1292,
    tail: 3377,
    tailJob: 516,
    bands: { coldFiles: 125, warmTail: 2279 },
    widest: 5,
    count: 20,
    widths: 4,
    killed: null,
  };
  const setup = amongCode({
    slots: 5,
    gateSlots: 2,
    running: [[2041, "gate", "gate", 1, 8597, "compile-hosts"]],
    queued: [],
    worker: {
      capacity: 20_000,
      reserve: 5475,
      estimates: { "fast mac": 7955, "fast full": 5475, hosts: 8597 },
      fits: { "fast mac": pooled },
      gateFits: { "fast mac": gate },
    },
  });
  const plan = `[10000${",1280".repeat(164)}]`;
  return among(
    plant,
    `${setup}
    const part = Object.assign(job([2040, "gate", "gate", 1, 7955, "fast mac"], "running"), { granted: 9053, given: 1, workers: 11, plan: ${plan} });
    const regrant = ledger.regrantOf(part, ${plan}, worker, running, queued);
    const gateSized = ledger.regrantOf(part, ${plan}, { ...worker, fits: { "fast mac": worker.gateFits["fast mac"] } }, running, queued);
    process.stdout.write(JSON.stringify({ regrant, gateSized }));`,
  );
}

function among<T>(plant: string, code: string): T {
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as T;
}

function deviceStartUnderFast(plant: string): number | null {
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const t0 = Date.now();
    const job = (id, cls, at, state = "queued") => ({
      id, class: cls, label: cls === "fast" ? "fast mac" : "sn-ios apps", state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 1800, memory: 4000, declared: 4000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1, submitted: t0 + at * 1000, started: state === "queued" ? null : t0 + at * 1000,
      exit: null, uploaded: 0, size: 0, cpu: 0, origin: { host: "serok", user: "u", pid: id, agent: cls === "fast" ? "agent" + (id % 3) : "devx" }, skipped: [], fitted: true,
      granted: null, given: null, preempted: null, lost: null, disk: null, longest: null,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: 4, capacity: 40000, level: 100, seen: t0, parts: [], optional: [], floor: 0, estimates: {}, floors: {}, fastKeep: 0, fits: {}, gateSlots: 2, reserve: 0, reserveSource: "", disk: null, diskFloor: 0, cores: {},
    };
    let queued = [job(1, "device", 0)];
    let running = [job(2, "fast", -30, "running"), job(3, "fast", -10, "running")];
    const ends = new Map([[2, t0 + 40000], [3, t0 + 60000]]);
    let next = 100;
    let started = null;
    for (let t = 0; t <= 1800 && started == null; t += 10) {
      const now = t0 + t * 1000;
      if (t % 30 === 0) queued.push(job(next++, "fast", t));
      running = running.filter((other) => ends.get(other.id) > now);
      for (let picked = ledger.pick(queued, worker, running, now); picked != null; picked = ledger.pick(queued, worker, running, now)) {
        queued = queued.filter((other) => other.id !== picked.id);
        running.push({ ...picked, state: "running", worker: "karger", attempt: 1, started: now });
        ends.set(picked.id, now + (picked.class === "fast" ? 70000 : 100000));
        if (picked.id === 1) started = t;
      }
    }
    process.stdout.write(JSON.stringify(started));`;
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

function workersAfterMigration(plant: string): Array<string> {
  const state = mkdtempSync(path.join(tmpdir(), "nativium-workers-"));
  try {
    const code = `
      const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
      const old = new Ledger(${JSON.stringify(state)});
      old.saveWorker({ name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {}, slots: 4, capacity: 20000, parts: [], optional: [], floor: 0, level: 100, seen: Date.now(), disk: null });
      old.db.exec("DROP INDEX done_plan; ALTER TABLE jobs DROP COLUMN plan; ALTER TABLE jobs DROP COLUMN killed; ALTER TABLE jobs DROP COLUMN queued; ALTER TABLE jobs DROP COLUMN live; ALTER TABLE jobs DROP COLUMN fence; PRAGMA user_version = 10");
      old.db.close();
      const ledger = new Ledger(${JSON.stringify(state)});
      process.stdout.write(JSON.stringify(ledger.workers().map(({ name }) => name)));`;
    return among(plant, code);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

function migratedEstimate(plant: string): number | null {
  const state = mkdtempSync(path.join(tmpdir(), "nativium-unsampled-"));
  try {
    const code = `
      const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
      const old = new Ledger(${JSON.stringify(state)});
      const insert = old.db.prepare("INSERT INTO jobs (spec, state, worker, attempt, submitted, started, ended, exit, peak) VALUES (?, 'done', 'muktedir', 1, 0, 0, ?, ?, ?)");
      const spec = (memory) => JSON.stringify({ class: "fast", label: "split", memory });
      for (let run = 0; run < 5; run++) insert.run(spec(4000), 60000, 0, 3000);
      insert.run(spec(8000), 6000, 137, 11624);
      old.db.exec("DROP INDEX done_plan; ALTER TABLE jobs DROP COLUMN plan; ALTER TABLE jobs DROP COLUMN killed; ALTER TABLE jobs DROP COLUMN queued; ALTER TABLE jobs DROP COLUMN live; ALTER TABLE jobs DROP COLUMN fence; PRAGMA user_version = 10");
      old.db.close();
      const ledger = new Ledger(${JSON.stringify(state)});
      process.stdout.write(JSON.stringify(ledger.measured("fast", "split")));`;
    return among(plant, code);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

function isFastIdleOnMuktedir(
  plant: string,
  { endedMinutesAgo, queued }: { endedMinutesAgo: number; queued: string },
): boolean {
  const state = mkdtempSync(path.join(tmpdir(), "nativium-fast-idle-"));
  try {
    const code = `
      const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
      const ledger = new Ledger(${JSON.stringify(state)});
      ledger.saveWorker({ name: "muktedir", host: "muktedir", remote: "", cpus: 24, dims: { os: "linux" }, toolchain: {}, devices: {}, quarantined: {}, slots: 3, capacity: 19500, parts: [], optional: [], floor: 0, level: 100, seen: Date.now(), disk: null });
      const spec = (os) => JSON.stringify({ class: "fast", label: "fast " + os, dims: { os }, devices: [], toolchain: {}, memory: 4000 });
      const now = Date.now();
      ledger.db.prepare("INSERT INTO jobs (spec, state, worker, attempt, submitted, started, ended, exit) VALUES (?, 'done', 'muktedir', 1, ?, ?, ?, 0)").run(spec("linux"), now - 3600000, now - 3600000, now - ${endedMinutesAgo} * 60000);
      if (${JSON.stringify(queued)} !== "") ledger.db.prepare("INSERT INTO jobs (spec, state, attempt, submitted) VALUES (?, 'queued', 0, ?)").run(spec(${JSON.stringify(queued)}), now);
      process.stdout.write(JSON.stringify(ledger.workers()[0].fastIdle));`;
    return among(plant, code);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

function reservedOnKarger(plant: string): { reserve: number; source: string } {
  const state = mkdtempSync(path.join(tmpdir(), "nativium-reserve-"));
  try {
    const code = `
      const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
      const ledger = new Ledger(${JSON.stringify(state)});
      const { reserve, reserveSource } = ledger.reserve({ name: "karger", capacity: 20000, parts: [{ "fast mac": 4000, "fast full": 8000 }, { hosts: 8000 }], optional: ["hosts"], floor: 8000, devices: {} });
      process.stdout.write(JSON.stringify({ reserve, source: reserveSource }));`;
    return among(plant, code);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

function pickedAmong(
  plant: string,
  setup: Parameters<typeof amongCode>[0],
  extras: Record<
    number,
    { given?: number; preempted?: number; granted?: number }
  > = {},
): number | null {
  return among(
    plant,
    `${amongCode(setup)}
    for (const other of [...running, ...queued]) Object.assign(other, ${JSON.stringify(extras)}[other.id] ?? {});
    const picked = ledger.pick(queued, worker, running, now);
    process.stdout.write(JSON.stringify(picked?.id ?? null));`,
  );
}

function preemptedAmong(
  plant: string,
  setup: Parameters<typeof amongCode>[0],
  extras: Record<
    number,
    { preempted?: number; longest?: number; granted?: number }
  > = {},
): { victims: Array<number>; grant: number | null } {
  return among(
    plant,
    `${amongCode(setup)}
    for (const other of running) Object.assign(other, ${JSON.stringify(extras)}[other.id] ?? {});
    const [gate] = queued;
    const victims = ledger.victimsFor(gate, worker, running, now);
    const left = running.filter((other) => !victims.includes(other));
    const blocked = ledger.blocker(gate, worker, left, now);
    process.stdout.write(JSON.stringify({ victims: victims.map(({ id }) => id), grant: blocked == null ? ledger.grantOf(gate, worker, left, null, ledger.canBorrow(gate, worker, [...queued, ...victims])) : null }));`,
  );
}

function momentOf1663(cpus: number): Parameters<typeof amongCode>[0] {
  return {
    slots: 5,
    gateSlots: 1,
    running: [
      [1661, "gate", "gate", 1.5, 17_739, "fast linux"],
    ] as Array<Queued>,
    queued: [
      [1663, "background", "scheduler", 0.1, 6000, "sched-coexist-a"],
    ] as Array<Queued>,
    worker: { cpus, capacity: 24_392, reserve: 16_028 },
  };
}

function tied(
  capacity: number,
  memory: number,
  minutes: number,
): Parameters<typeof amongCode>[0] {
  return {
    slots: 6,
    gateSlots: 0,
    running: [
      [701, "fast", "speed", 3, 8000],
      [702, "device", "devx", 3, 8000],
      [703, "background", "devx", minutes, memory],
    ] as Array<Queued>,
    queued: [[704, "gate", "gate", 0, 12_000, "fast mac"]] as Array<Queued>,
    worker: { capacity, reserve: 12_000 },
  };
}

const TWO_DEVICES: Parameters<typeof amongCode>[0] = {
  slots: 6,
  gateSlots: 0,
  running: [
    [901, "device", "devx", 30, 6500],
    [902, "device", "devx", 5, 6500],
  ] as Array<Queued>,
  queued: [[904, "gate", "gate", 0, 12_000, "fast mac"]] as Array<Queued>,
  worker: { capacity: 20_000, reserve: 12_000 },
};

function queuedDevice(memory: number): Parameters<typeof amongCode>[0] {
  return {
    slots: 4,
    gateSlots: 2,
    running: [] as Array<Queued>,
    queued: [[700, "device", "devx", 1, memory]] as Array<Queued>,
    worker: { capacity: 20_000, reserve: 3622, fastKeep: 8435 },
  };
}

function besideFast(fast: number): Parameters<typeof amongCode>[0] {
  return {
    slots: 4,
    gateSlots: 2,
    running: [
      [801, "gate", "gate", 2, 3622, "fast mac"],
      [802, "fast", "speed", 5, fast],
      [803, "device", "devx", 4, 6500],
    ] as Array<Queued>,
    queued: [
      [804, "gate", "gate", 0, 8597, "compile-hosts ios"],
    ] as Array<Queued>,
    worker: {
      capacity: 20_000,
      reserve: 3622,
      parts: [{ "fast mac": 4000 }, { hosts: 8000 }],
      optional: ["hosts"],
      estimates: { "fast mac": 3622, hosts: 8597 },
      floors: { "fast mac": 3293, hosts: 7815 },
    },
  };
}

const series: Array<Queued> = Array.from({ length: 14 }, (_, index): Queued => [
  600 + index,
  "device",
  "devx",
  13 - index * 0.1,
]);

async function besideGate(
  plant: string,
  cpus: number,
): Promise<{ running: number; early: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 20_000, slots: 6, cpus });
  const file = path.join(scheduler.root, "order");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "5000",
      "--",
      "sh",
      "-c",
      "echo started; sleep 6",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(() => gate.output().includes("started\n"), 10_000, gate.output);
  const job = [
    "--class",
    "background",
    "--mem",
    "2000",
    "--",
    "sh",
    "-c",
    `echo started >> ${file}; sleep 2`,
  ];
  const first = scheduler.run(job);
  const second = scheduler.run(job);
  const running = await placed(scheduler, [first, second]);
  const read = (): string =>
    existsSync(file) ? readFileSync(file, "utf8") : "";
  await reached(
    () => read().split("\n").filter(Boolean).length === running,
    10_000,
    () => scheduler.status(),
  );
  const early = read();
  await Promise.all([gate.done, first.done, second.done]);
  scheduler.stop();
  return { running, early };
}

function readOrEmpty(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
}

async function planBesideAgent(
  plant: string,
): Promise<{ planClass: string; part: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 2,
    parts: "fast mac=500",
  });
  const agentStarted = path.join(scheduler.root, "agent");
  const ended = path.join(scheduler.root, "ended");
  const agent = scheduler.run([
    "--mem",
    "500",
    "--",
    "sh",
    "-c",
    `touch ${agentStarted}; sleep 6; touch ${ended}`,
  ]);
  await reached(() => existsSync(agentStarted), 10_000, agent.output);
  const planFile = path.join(scheduler.root, "plan");
  const plan = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "200",
      "--label",
      "fast mac plan",
      "--",
      "sh",
      "-c",
      `echo $NATIVIUM_SCHEDULER_CLASS > ${planFile}; sleep 8`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await reached(
    () => scheduler.status().includes("fast mac plan"),
    10_000,
    () => scheduler.status(),
  );
  const partFile = path.join(scheduler.root, "part");
  const part = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "500",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `[ -e ${ended} ] && echo waited > ${partFile} || echo at-once > ${partFile}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await Promise.all(
    [agent, plan, part].map(async (run) => within(run, 40_000)),
  );
  await reached(() => existsSync(ended), 1000, agent.output);
  scheduler.stop();
  return { planClass: readOrEmpty(planFile), part: readOrEmpty(partFile) };
}

describe("the scheduler", () => {
  it("starts a waiting gate before a background job that was queued first, and the control that ignores classes starts them in arrival order", async ({
    expect,
  }) => {
    expect(await order("")).toBe("gate\nbackground\n");
    expect(await order("priority")).toBe("background\ngate\n");
  });

  it("starts agent jobs beside a running gate while their planned cores fit the host's, so on 4 cores a 2-core gate takes one 2-core background job and holds the next while on 8 cores both start, and the controls that ignore cores and that allow only one fast part or device job beside a gate start both on 4 and neither on 8", async ({
    expect,
  }) => {
    const [four, eight, ignored, single] = await Promise.all([
      besideGate("", 4),
      besideGate("", 8),
      besideGate("cores-ignored", 4),
      besideGate("one-beside", 8),
    ]);
    expect(four).toEqual({ running: 1, early: "started\n" });
    expect(eight.running).toBe(2);
    expect(ignored.running).toBe(2);
    expect(single).toEqual({ running: 0, early: "" });
  });

  it("keeps a gate job above device jobs aged past five minutes, so it starts at once on its reserved slot while they wait on the full agent slot, and lets a gate pass a job it can't wait on; the controls that age jobs above the gate and hold a gate behind a skipped job leave it queued", ({
    expect,
  }) => {
    expect(pickedOnKarger("")).toEqual({ order: [171, 155, 156], picked: 171 });
    expect(pickedOnKarger("aged-above-gate")).toEqual({
      order: [155, 156, 171],
      picked: 171,
    });
    expect(
      pickedOnKarger("aged-above-gate,gate-behind-skipped").picked,
    ).toBeNull();
  });

  it("admits a job labeled as a gate part's plan as an agent fast job, so it never takes a slot kept for the gate's parts, and the control that admits it as a gate part makes the part wait", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      planBesideAgent(""),
      planBesideAgent("plan-as-gate"),
    ]);
    expect(kept).toEqual({ planClass: "fast", part: "at-once" });
    expect(planted).toEqual({ planClass: "gate", part: "waited" });
  });
  it("leaves the last agent slot free when only another agent's aged 15-job device series waits, so a fast job submitted later starts at once, and the control without the kept slot starts the series' next job in it", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 2,
      running: [[599, "device", "devx", 14]] as Array<Queued>,
      queued: series,
    };
    expect(pickedAmong("", karger)).toBeNull();
    expect(pickedAmong("no-fast-slot", karger)).toBe(600);
    expect(
      pickedAmong("", {
        ...karger,
        queued: [...series, [611, "fast", "validation", 0]],
      }),
    ).toBe(611);
  });
  it("starts a background job before a device job, since device jobs are long batches, and the control with the old class order starts the device job", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 0,
      running: [] as Array<Queued>,
      queued: [
        [700, "device", "devx", 2],
        [701, "background", "speed", 1],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(701);
    expect(pickedAmong("device-before-background", karger)).toBe(700);
  });
  it("interleaves one agent's device series with another agent's later device job, and the control without fair share runs the series first", ({
    expect,
  }) => {
    const karger = {
      slots: 6,
      gateSlots: 2,
      running: [[599, "device", "devx", 6]] as Array<Queued>,
      queued: [
        ...series
          .slice(0, 5)
          .map(([id, cls, agent], index): Queued => [
            id,
            cls,
            agent,
            5 - index,
          ]),
        [800, "device", "validation", 0.5],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(800);
    expect(pickedAmong("no-fair-share", karger)).toBe(600);
  });
  it("starts a fast job submitted behind a device series queued past five minutes, because aging lifts a job only to just below fast, and the control that ages it to fast starts the series first", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 2,
      running: [] as Array<Queued>,
      queued: [
        [900, "device", "devx", 22],
        [902, "device", "devx", 21],
        [903, "device", "devx", 20],
        [901, "fast", "validation", 0],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(901);
    expect(pickedAmong("aged-to-fast", karger)).toBe(900);
  });
  it("starts a device job aged past five minutes before fresh background and device jobs from other agents, so a device job is never passed over by them for longer than the aging bound, and the control without aging starts the background job", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 2,
      running: [] as Array<Queued>,
      queued: [
        [900, "device", "devx", 6],
        [904, "background", "speed", 0],
        [905, "device", "validation", 0],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(900);
    expect(pickedAmong("no-aging", karger)).toBe(904);
  });
  it("keeps a fast job's memory in Karger's room outside the gate's reservation, so a device job that would leave less than fast mac's 8435 MB waits while one that leaves enough starts, and the control that keeps no memory starts the large one", ({
    expect,
  }) => {
    expect(pickedAmong("", queuedDevice(8500))).toBeNull();
    expect(pickedAmong("no-fast-memory", queuedDevice(8500))).toBe(700);
    expect(pickedAmong("", queuedDevice(6500))).toBe(700);
  });
  it("replays gate part 1495 on muktedir, where preempting fast job 1491 alone frees the part's share, so it keeps background job 1439 and its 397 s of work and takes only its 12200 MB share while 1491 waits, and the controls that take victims in class order and borrow over a waiting job preempt both and take 14500 MB", ({
    expect,
  }) => {
    const moment = {
      slots: 3,
      gateSlots: 1,
      running: [
        [1439, "background", "validation", 6.6, 5000],
        [1491, "fast", "validation", 2.3, 9514, "fast linux"],
      ] as Array<Queued>,
      queued: [
        [1495, "gate", "gate", 0, 19_500, "fast linux"],
      ] as Array<Queued>,
      worker: {
        capacity: 19_500,
        reserve: 12_200,
        floor: 6000,
        parts: [{ "fast linux": 9000 }],
        estimates: { "fast linux": 12_200 },
        floors: { "fast linux": 16_134 },
      },
    };
    const granted = { 1439: { granted: 5000 }, 1491: { granted: 9514 } };
    expect(preemptedAmong("", moment, granted)).toEqual({
      victims: [1491],
      grant: 12_200,
    });
    expect(preemptedAmong("borrow-over-queued", moment, granted).grant).toBe(
      14_500,
    );
    expect(
      preemptedAmong("class-order-victims", moment, granted).victims,
    ).toEqual([1439, 1491]);
  });
  it("replays gate part 1645 on muktedir, where four agent jobs held 13962 MB of its 16028 MB reservation and no two of them free that much, so it preempts the three that lose the least work and takes its 16661 MB share, not the 2701 MB its preemption freed beyond it, and the control that borrows over the jobs it preempted takes that too", ({
    expect,
  }) => {
    const moment = {
      slots: 5,
      gateSlots: 1,
      running: [
        [1617, "background", "scheduler", 0.77, 5000],
        [1638, "background", "validation", 0.85, 6000],
        [1641, "fast", "validation", 0.7, 5663, "fast linux"],
        [1639, "fast", "speed", 0.865, 5663, "fast linux"],
      ] as Array<Queued>,
      queued: [
        [1645, "gate", "gate", 0, 24_392, "fast linux"],
      ] as Array<Queued>,
      worker: {
        capacity: 24_392,
        reserve: 16_028,
        floor: 6000,
        parts: [{ "fast linux": 9000 }],
        estimates: { "fast linux": 16_661 },
        floors: { "fast linux": 15_146 },
      },
    };
    const granted = {
      1617: { granted: 5000 },
      1638: { granted: 6000 },
      1641: { granted: 5663 },
      1639: { granted: 5663 },
    };
    expect(preemptedAmong("", moment, granted)).toEqual({
      victims: [1617, 1638, 1641],
      grant: 16_661,
    });
    expect(preemptedAmong("borrow-over-queued", moment, granted).grant).toBe(
      19_362,
    );
  });
  it("starts a gate part with fewer workers beside a job it preempted before, which it may not preempt again, in the memory left above its floor, and the control that waits for the protected job makes the part wait", ({
    expect,
  }) => {
    const moment = {
      slots: 4,
      gateSlots: 1,
      running: [[950, "background", "speed", 3, 10_000]] as Array<Queued>,
      queued: [[951, "gate", "gate", 0, 12_000, "fast mac"]] as Array<Queued>,
      worker: {
        capacity: 20_000,
        reserve: 12_000,
        parts: [{ "fast mac": 4000 }],
        estimates: { "fast mac": 12_000 },
        floors: { "fast mac": 9000 },
      },
    };
    const spared = { 950: { preempted: 900, granted: 10_000 } };
    expect(preemptedAmong("", moment, spared)).toEqual({
      victims: [],
      grant: 10_000,
    });
    expect(preemptedAmong("gate-waits-for-protected", moment, spared)).toEqual({
      victims: [],
      grant: null,
    });
  });
  it("replays job 6958 on muktedir, which borrowed the gate's reservation beside job 6960 though each had been preempted before, so gate part 7025 could stop neither and waited 374 s: it now waits until both fit outside the reservation, one alone still borrows, and the control that lets them borrow together starts it", ({
    expect,
  }) => {
    const moment = (second: number): Parameters<typeof pickedAmong>[1] => ({
      slots: 5,
      gateSlots: 1,
      running: [
        [6960, "background", "checkpoint", 4, 7300],
        [7010, "background", "review", 2, 4500],
      ],
      queued: [[6958, "device", "devx", 20, second]],
      worker: { capacity: 24_392, reserve: 10_925, lends: true },
    });
    const both = {
      6958: { preempted: 6966 },
      6960: { preempted: 6981, granted: 7300 },
      7010: { granted: 4500 },
    };
    expect(pickedAmong("", moment(7300), both)).toBeNull();
    expect(pickedAmong("", moment(6100), both)).toBe(6958);
    expect(
      pickedAmong("", moment(7300), { ...both, 6960: { granted: 7300 } }),
    ).toBe(6958);
    expect(pickedAmong("preempted-borrow-together", moment(7300), both)).toBe(
      6958,
    );
  });

  it("starts a job larger than the room outside the reservation once the other stopped job ends, and never lets a second one pass it while it holds the reservation, though the control does", ({
    expect,
  }) => {
    const moment = (
      running: Parameters<typeof pickedAmong>[1]["running"],
    ): Parameters<typeof pickedAmong>[1] => ({
      slots: 5,
      gateSlots: 1,
      running,
      queued: [
        [2, "background", "large", 40, 14_000],
        [3, "fast", "small", 1, 5000],
      ],
      worker: { capacity: 24_392, reserve: 10_925, lends: true },
    });
    const stopped = {
      1: { preempted: 9, granted: 5000 },
      2: { preempted: 9 },
      3: { preempted: 9 },
      4: { granted: 5000 },
    };
    const beside = moment([[1, "background", "first", 4, 5000]]);
    expect(pickedAmong("", beside, stopped)).toBeNull();
    expect(pickedAmong("", moment([]), stopped)).toBe(2);
    expect(
      pickedAmong("", moment([[4, "background", "new", 4, 5000]]), stopped),
    ).toBe(2);
    const alone = { ...beside, queued: beside.queued.slice(0, 1) };
    expect(pickedAmong("", alone, stopped)).toBeNull();
    expect(pickedAmong("preempted-borrow-together", alone, stopped)).toBe(2);
    expect(pickedAmong("preempted-passes-reserved", moment([]), stopped)).toBe(
      3,
    );
  });
  it("sizes a preempted job's room beside the fast floor with the gate's idle reservation lent, as for any agent job, so it starts while no gate part is queued, and the control that never lends to a preempted job again holds it", ({
    expect,
  }) => {
    const moment = {
      slots: 4,
      gateSlots: 1,
      running: [] as Array<Queued>,
      queued: [[960, "background", "speed", 1, 10_000]] as Array<Queued>,
      worker: {
        capacity: 20_000,
        reserve: 12_000,
        lends: true,
        fastKeep: 4000,
      },
    };
    const preempted = { 960: { preempted: 959 } };
    expect(pickedAmong("", moment, preempted)).toBe(960);
    expect(pickedAmong("no-reborrow", moment, preempted)).toBeNull();
  });
  it("replays background job 1663 on muktedir, held 10 s beside gate part 1661 by the rule that let only one fast part or device job run beside a gate, which now starts at once since the part's 17 workers and its own 2 planned cores fit muktedir's 24, waits on a host with 18, and the control with the old rule holds it", ({
    expect,
  }) => {
    const given = { 1661: { given: 17 } };
    expect(pickedAmong("", momentOf1663(24), given)).toBe(1663);
    expect(pickedAmong("", momentOf1663(18), given)).toBeNull();
    expect(pickedAmong("one-beside", momentOf1663(24), given)).toBeNull();
  });
  it("replays background job 1546, held 6 min on muktedir by the agent slot kept for fast jobs while no fast job had run there in 10 min or was queued for it, which now starts at once, and keeps that slot while a fast job ran there in the last 10 min or one that can run there is queued, and the control that always keeps it holds 1546", ({
    expect,
  }) => {
    const moment = {
      slots: 3,
      gateSlots: 1,
      running: [[1538, "background", "flakes", 1.6, 3000]] as Array<Queued>,
      queued: [[1546, "background", "scheduler", 0.5, 3000]] as Array<Queued>,
    };
    expect(pickedAmong("", { ...moment, worker: { fastIdle: true } })).toBe(
      1546,
    );
    expect(
      pickedAmong("", { ...moment, worker: { fastIdle: false } }),
    ).toBeNull();
    const idle = { endedMinutesAgo: 11, queued: "" };
    expect(isFastIdleOnMuktedir("", idle)).toBe(true);
    expect(isFastIdleOnMuktedir("", { ...idle, queued: "darwin" })).toBe(true);
    expect(isFastIdleOnMuktedir("", { ...idle, endedMinutesAgo: 9 })).toBe(
      false,
    );
    expect(isFastIdleOnMuktedir("", { ...idle, queued: "linux" })).toBe(false);
    expect(isFastIdleOnMuktedir("fast-floor-always", idle)).toBe(false);
  });
  it("replays gate part 1679 on muktedir, a cold 308-file part (critical path 32) that started with 1661's warm plan (critical path 6) and ran 4 workers in 12142 MB: regranted from its own plan, capped by the 23 workers it was submitted with and never by the 4 it started with, it preempts background job 1677 past its reservation, as a cold part may up to its band's need, and runs 18 workers, one past the widest 17 the fit has seen, in 13866 MB, 7490 from the reservation and 6376 borrowed, and the control that sizes from the last part's plan runs 6", ({
    expect,
  }) => {
    const { victims, ...regrant } = regrantOf1679("");
    expect(regrant).toEqual({
      memory: 13_866,
      workers: 18,
      critical: 32,
      reserved: 7490,
      borrowed: 6376,
    });
    expect(victims).toMatchObject([{ id: 1677 }]);
    expect(regrantOf1679("last-plan-sizing").workers).toBe(6);
  });
  it("regrants gate part 2040 on Karger from the gate-only fit admission and the reservation sized it from, never the fit pooled with agent fast parts whose cold tail came from agent job 763, so the regrant is what the gate fit sizes, and the control that regrants from the pooled fit sizes it from the agents' line", ({
    expect,
  }) => {
    const kept = regrantOf2040("");
    expect(kept.regrant).toEqual(kept.gateSized);
    const planted = regrantOf2040("regrant-from-pooled-fit");
    expect(planted.regrant.memory).not.toBe(planted.gateSized.memory);
  });
  it("breaks a tie in lost work by preempting the fewest jobs, then by class order, background before device before fast", ({
    expect,
  }) => {
    expect(preemptedAmong("", tied(26_000, 2000, 0)).victims).toEqual([702]);
    expect(preemptedAmong("", tied(28_000, 8000, 3)).victims).toEqual([703]);
  });
  it("preempts the youngest of two device jobs that each free enough, spares a job past half its measured longest run and one preempted before, and lets the gate wait when only those could free its memory; the controls that preempt late jobs and preempt again each pick the spared job", ({
    expect,
  }) => {
    expect(preemptedAmong("", TWO_DEVICES).victims).toEqual([902]);
    const late = { 902: { longest: 8 * 60_000 } };
    expect(preemptedAmong("", TWO_DEVICES, late).victims).toEqual([901]);
    expect(preemptedAmong("preempt-late", TWO_DEVICES, late).victims).toEqual([
      902,
    ]);
    const spared = { 901: { preempted: 900 }, 902: { longest: 8 * 60_000 } };
    const waiting = preemptedAmong("", TWO_DEVICES, spared);
    expect(waiting).toEqual({ victims: [], grant: null });
    expect(preemptedAmong("repreempt", TWO_DEVICES, spared).victims).toEqual([
      901,
    ]);
  });
  it("starts a hosts part beside a fast job without preempting it when what is left covers the part's measured largest peak, giving up only its margin, preempts the fast job when it doesn't, and the control that always preempts takes the fast job", ({
    expect,
  }) => {
    expect(preemptedAmong("", besideFast(8435))).toEqual({
      victims: [803],
      grant: 7943,
    });
    expect(preemptedAmong("", besideFast(9000))).toEqual({
      victims: [802],
      grant: 8597,
    });
    expect(preemptedAmong("preempt-fast", besideFast(8435)).victims).toEqual([
      802,
    ]);
  });
  it("reserves on Karger only the gate parts every gate runs, leaving out the hosts build a gate may skip, and the control that reserves it too holds back both", ({
    expect,
  }) => {
    const kept = reservedOnKarger("");
    expect(kept.reserve).toBe(8000);
    expect(kept.source).toContain("not reserving hosts, which a gate may skip");
    expect(reservedOnKarger("reserve-optional").reserve).toBe(12_000);
  });
  it("drops from every estimate the peak of a muktedir job its cap killed within seconds, which the worker read as the whole host's memory because the job's unit was gone before its first sample, and the control that keeps it estimates from that peak", ({
    expect,
  }) => {
    expect(migratedEstimate("")).toBe(Math.ceil(3000 * 1.1));
    expect(migratedEstimate("keep-unsampled")).toBe(12_787);
  });
  it("keeps the registered workers when a deploy migrates the ledger, so a job submitted during the restart still finds them, and the control that drops them leaves none", ({
    expect,
  }) => {
    expect(workersAfterMigration("")).toEqual(["karger"]);
    expect(workersAfterMigration("drop-workers")).toEqual([]);
  });
  it("reserves a host's next slot and memory for a job that waited half its queue limit, so a device job starts before its limit while fast jobs arrive every 30 s, and the control without the reservation starves it", ({
    expect,
  }) => {
    const kept = deviceStartUnderFast("");
    expect(kept).not.toBeNull();
    expect(kept).toBeGreaterThanOrEqual(900);
    expect(kept).toBeLessThan(1800);
    expect(deviceStartUnderFast("no-reservation")).toBeNull();
  });

  it("starts a fast job in the kept fast slot while a device job holds the host's reservation, and the control that reserves the kept slot too holds it back", ({
    expect,
  }) => {
    const setup = {
      slots: 4,
      gateSlots: 2,
      running: [[901, "device", "other", 5]] as Array<Queued>,
      queued: [
        [902, "device", "devx", 20],
        [903, "fast", "speed", 0],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", setup)).toBe(903);
    expect(pickedAmong("reserve-kept-slot", setup)).toBeNull();
  });
});
