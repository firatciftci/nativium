import process from "node:process";
import { describe, it } from "vitest";
import type {
  Class,
  Decision,
  Job,
  Reported,
  Reservation,
  Worker,
} from "./scheduler/ledger.ts";
import {
  attemptKey,
  besideOn,
  blocker,
  creditGate,
  decide,
  doesFreeEnough,
  gateSlotsOf,
  heldAttempts,
  heldBy,
  isOnline,
  isPastWait,
  isProtected,
  newReservation,
  PREEMPT_BOUND,
  renewReservation,
  reservedOn,
} from "./scheduler/ledger.ts";
import { FENCE_BOUND, seconds } from "./scheduler/shared.ts";

const SEEDS = 300;
const PAST_BOUND = / passed its bound at \d+ s without starting/;
const PAST_WAIT = / was still queued at \d+ s, past its \d+ s wait/;
const PAST_MEMORY =
  / beside the old attempt of .+, so they hold \d+ of \d+ MB$/;
const PAST_DEVICES =
  / beside the old attempt of .+, so \d+ hold sn-[\w-]+, which takes \d+$/;
const CONTROLS: Array<{ plant: string; caught: RegExp; from?: number }> = [
  { plant: "pass-reserved-head", caught: / ahead of reserved job / },
  { plant: "one-agent-slot", caught: /^a host with 3 slots .+ keeps 1 / },
  { plant: "last-slot-to-gate", caught: /^a host with 1 slots .+ keeps 0 / },
  { plant: "gate-restarts-wait", caught: PAST_WAIT },
  { plant: "wait-bound", caught: PAST_WAIT },
  {
    plant: "bound-from-submit",
    caught: / failed at \d+ s, before its \d+ s wait/,
  },
  { plant: "no-gate-extension", caught: PAST_BOUND },
  { plant: "no-reserved-preempt", caught: PAST_BOUND },
  { plant: "queued-gate-defers", caught: PAST_BOUND },
  { plant: "gate-over-current", caught: PAST_BOUND },
  { plant: "rejoin-keeps-join", caught: PAST_BOUND, from: 248 },
  { plant: "ahead-ends-bound", caught: PAST_BOUND, from: 102 },
  { plant: "kept-holds-reserved,no-keep-aging", caught: PAST_BOUND },
  { plant: "no-held-extension", caught: PAST_BOUND, from: 108 },
  { plant: "repreempt", caught: / was preempted a second time$/ },
  { plant: "shared-role", caught: / took serok-gate's slot, / },
  { plant: "class-order-victims", caught: / freed enough losing \d+ s$/ },
  { plant: "unheld-attempt", caught: PAST_MEMORY },
  { plant: "held-without-memory", caught: PAST_MEMORY },
  { plant: "held-without-devices", caught: PAST_DEVICES, from: 79 },
  { plant: "lent-device", caught: PAST_DEVICES },
  {
    plant: "held-without-slot",
    caught: / agent jobs run in the \d+ slots the gate leaves$/,
  },
  { plant: "beside-own-attempt", caught: / beside its own old attempt$/ },
];
const TICK = 30;
const ARRIVALS = 3 * 3600;
const HORIZON = 8 * 3600;
const PLAN: Array<number> = [];
for (let file = 0; file < 60; file++) PLAN.push(20_000);

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function fit(base: number, cost: number, widest: number) {
  return {
    base,
    cost,
    widest,
    count: 20,
    widths: 2,
    killed: null,
    tail: 0,
    tailJob: null,
  };
}

function isPhoneAway(now: number): boolean {
  const at = (now / seconds(1)) % 1500;
  return at >= 900 && at < 1200;
}

function hosts(now: number, isInflated: boolean): Array<Worker> {
  const base = {
    remote: "",
    cpus: 16,
    toolchain: {},
    quarantined: {},
    level: 100,
    seen: now,
    optional: [],
    estimates: {},
    floors: {},
    reserveSource: "",
    lends: true,
    disk: null,
    footprints: {},
    cores: {},
    fastIdle: false,
    diskFloor: 0,
    diskSource: "",
  };
  return [
    {
      ...base,
      name: "karger",
      host: "karger",
      dims: { os: "darwin", host: "karger" },
      devices: {
        "sn-ios": { platform: "ios", count: 2 },
        ...(!isPhoneAway(now) && {
          "sn-pixel-6a": { platform: "android", count: 1 },
        }),
      },
      slots: 4,
      capacity: 20_000,
      parts: [{ "fast mac": 8139 }],
      floor: 8000,
      fastKeep: isInflated ? 20_000 : 4275,
      fits: { "fast mac": fit(374, isInflated ? 4000 : 1171, 6) },
      gateSlots: isInflated ? 3 : 1,
      reserve: 8142,
    },
    {
      ...base,
      name: "muktedir",
      host: "muktedir",
      dims: { os: "linux", host: "muktedir" },
      devices: { "sn-android": { platform: "android", count: 1 } },
      slots: 3,
      capacity: 19_500,
      parts: [{ "fast linux": 13_500 }],
      floor: 6000,
      fastKeep: isInflated ? 19_500 : 12_200,
      fits: { "fast linux": fit(1412, isInflated ? 3000 : 718, 18) },
      gateSlots: isInflated ? 2 : 1,
      reserve: 13_500,
    },
    {
      ...base,
      name: "serok-gate",
      host: "serok",
      dims: { os: "darwin", host: "serok", role: "gate" },
      devices: {},
      slots: 1,
      capacity: 4000,
      parts: [],
      floor: 0,
      fastKeep: 0,
      fits: {},
      gateSlots: 0,
      reserve: 0,
    },
  ];
}

type Sim = Job & {
  duration: number;
  reservation: Reservation;
  requeued: number;
};

type Lingering = Reported & {
  worker: string;
  memory: number;
  since: number;
  until: number;
};
type Lost = {
  next: () => number;
  lingering: Array<Lingering>;
  preemptedAt: Map<string, number>;
  isLosing: boolean;
};

function job(
  id: number,
  now: number,
  klass: Class,
  label: string,
  os: string,
  memory: number,
  duration: number,
  devices: Array<string> = [],
): Sim {
  const isPlanned = klass === "fast" || klass === "gate";
  return {
    id,
    label,
    class: klass,
    dims: { os },
    devices,
    checkout: null,
    commit: null,
    tree: null,
    staged: null,
    toolchain: {},
    limit: 1800,
    memory,
    declared: memory,
    workers: isPlanned ? 12 : null,
    command: ["true"],
    env: {},
    nice: 0,
    wait: 1800,
    origin: null,
    fitted: true,
    skipped: [],
    state: "queued",
    worker: null,
    attempt: 0,
    submitted: now,
    started: null,
    exit: null,
    uploaded: 0,
    size: 0,
    cpu: 0,
    granted: null,
    given: null,
    preempted: null,
    lost: null,
    disk: null,
    queued: null,
    live: null,
    longest: seconds(1800),
    plan: isPlanned ? PLAN : null,
    duration: seconds(duration),
    reservation: newReservation(),
    requeued: 0,
  };
}

function between(next: () => number, low: number, high: number): number {
  return Math.round(low + next() * (high - low));
}

function gatePair(next: () => number, id: number, now: number): Array<Sim> {
  return [
    job(id, now, "gate", "fast mac", "darwin", 8000, between(next, 300, 700)),
    job(
      id + 1,
      now,
      "gate",
      "fast linux",
      "linux",
      13_000,
      between(next, 300, 700),
    ),
    {
      ...job(
        id + 2,
        now,
        "gate",
        "gate batch",
        "",
        300,
        between(next, 400, 900),
      ),
      dims: { role: "gate" },
    },
  ];
}

function fastPart(next: () => number, id: number, now: number): Sim {
  const os = next() < 0.5 ? "darwin" : "linux";
  return job(
    id,
    now,
    "fast",
    `fast ${os === "darwin" ? "mac" : "linux"}`,
    os,
    between(next, 6000, 16_000),
    between(next, 300, 900),
  );
}

function deviceRun(next: () => number, id: number, now: number): Sim {
  const devices = ["sn-ios", "sn-ios", "sn-ios", "sn-pixel-6a", "sn-android"];
  const device = devices[Math.floor(next() * devices.length)] ?? "sn-ios";
  return job(
    id,
    now,
    "device",
    `${device} suite`,
    device === "sn-android" ? "linux" : "darwin",
    device === "sn-ios" ? 4500 : 7300,
    between(next, 120, 900),
    [device],
  );
}

function backgroundLoop(next: () => number, id: number, now: number): Sim {
  return job(
    id,
    now,
    "background",
    "loop",
    next() < 0.5 ? "darwin" : "linux",
    between(next, 1000, 9000),
    between(next, 60, 1200),
  );
}

function arrivals(next: () => number, id: number, now: number): Array<Sim> {
  const roll = next();
  if (roll < 0.015) return gatePair(next, id, now);
  if (roll < 0.055) return [fastPart(next, id, now)];
  if (roll < 0.085) return [deviceRun(next, id, now)];
  if (roll < 0.105) return [backgroundLoop(next, id, now)];
  return [];
}

function isKeptFastStart(
  started: Job,
  worker: Worker,
  running: Array<Job>,
): boolean {
  return (
    started.class === "fast" &&
    worker.slots - gateSlotsOf(worker) >= 2 &&
    running.every((other) => other.id === started.id || other.class !== "fast")
  );
}

function name(job: Job): string {
  return `job ${job.id} (${job.class} ${job.label})`;
}

function checkWait(waiting: Sim, now: number): string | null {
  const since = Math.max(waiting.submitted, waiting.requeued);
  if (isPastWait(waiting, now)) {
    waiting.state = "done";
    waiting.exit = 75;
    return now - since <= seconds(waiting.wait)
      ? `${name(waiting)} failed at ${now / seconds(1)} s, before its ${waiting.wait} s wait from ${since / seconds(1)} s`
      : null;
  }
  return now - since > seconds(waiting.wait) + seconds(TICK)
    ? `${name(waiting)} was still queued at ${now / seconds(1)} s, past its ${waiting.wait} s wait from ${since / seconds(1)} s`
    : null;
}

function passedBound(
  waiting: Sim,
  workers: Array<Worker>,
  live: Array<Job>,
  now: number,
): string | null {
  const held = renewReservation(
    waiting.reservation,
    waiting,
    workers,
    live,
    now,
  );
  if (held == null) return null;
  return now > held.until && held.until < held.ceiling
    ? `${name(waiting)} passed its bound at ${now / seconds(1)} s without starting, submitted at ${waiting.submitted / seconds(1)} s`
    : null;
}

function checkBounds(
  jobs: Array<Sim>,
  workers: Array<Worker>,
  lost: Lost,
  now: number,
): string | null {
  const live = inUse(jobs, workers, lost, now);
  for (const waiting of jobs) {
    if (waiting.state !== "queued" || waiting.class === "gate") continue;
    const found =
      checkWait(waiting, now) ??
      (waiting.exit == null ? passedBound(waiting, workers, live, now) : null);
    if (found != null) return found;
    creditGate(waiting.reservation, waiting, workers, live, now, seconds(TICK));
  }
  return null;
}

function linger(
  { id, attempt, worker, granted, memory }: Sim,
  { next, lingering }: Pick<Lost, "next" | "lingering">,
  now: number,
): void {
  const kept = next() < 0.15 ? 2400 : between(next, 10, 90);
  lingering.push({
    id,
    attempt,
    worker: worker ?? "",
    memory: granted ?? memory,
    since: now,
    until: now + seconds(kept),
  });
}

function requeue(
  jobs: Array<Sim>,
  decision: Decision,
  lost: Lost,
  now: number,
): string | null {
  for (const victim of decision.victims) {
    const held = jobs.find(({ id }) => id === victim.id);
    if (held == null) continue;
    if (held.preempted != null)
      return `${name(held)} was preempted a second time`;
    if (lost.isLosing) {
      linger(held, lost, now);
      lost.preemptedAt.set(attemptKey(held), now);
    }
    held.state = "queued";
    held.worker = null;
    held.started = null;
    held.preempted = decision.reserved?.id ?? decision.gate?.id ?? 0;
    held.queued = now;
    held.requeued = now;
    held.reservation = newReservation();
  }
  for (const passed of decision.passed) {
    const held = jobs.find(({ id }) => id === passed.id);
    if (held != null) held.queued = now;
  }
  return null;
}

function passing(
  started: Job,
  worker: Worker,
  queued: Array<Job>,
  running: Array<Job>,
  decision: Decision,
  now: number,
): string | null {
  const reserved = reservedOn(queued, worker, running, now);
  if (
    reserved != null &&
    reserved.id !== started.id &&
    started.class !== "gate" &&
    started.submitted >= reserved.submitted &&
    !isKeptFastStart(started, worker, decision.running)
  )
    return `${name(started)} started on ${worker.name} ahead of reserved ${name(reserved)}`;
  return null;
}

function costlierVictims(
  worker: Worker,
  current: Array<Job>,
  decision: Decision,
  now: number,
): string | null {
  const { gate, choice } = decision;
  if (gate == null || choice == null || choice.victims.length === 0)
    return null;
  const lender = { ...worker, lends: false };
  const onHost = current.filter(
    (job) =>
      job.worker === worker.name &&
      job.state !== "queued" &&
      job.isReleasing !== true,
  );
  const borrowers = onHost.filter(
    (job) =>
      job.class !== "gate" && job.state === "running" && !isProtected(job, now),
  );
  if (borrowers.length > 12) return null;
  for (let mask = 1; mask < 2 ** borrowers.length; mask++) {
    const chosen = borrowers.filter((_, index) => (mask & (1 << index)) !== 0);
    let lost = 0;
    for (const job of chosen) lost += now - (job.started ?? now);
    if (lost < choice.lost && doesFreeEnough(gate, lender, onHost, chosen, now))
      return `${name(gate)} preempted ${choice.victims.map((job) => name(job)).join(", ")}, losing ${choice.lost / seconds(1)} s, while ${chosen.map((job) => name(job)).join(", ")} freed enough losing ${lost / seconds(1)} s`;
  }
  return null;
}

function lapse(jobs: Array<Sim>, { next, lingering }: Lost, now: number): void {
  if (next() >= 0.004) return;
  const worker = next() < 0.5 ? "karger" : "muktedir";
  for (const lost of jobs) {
    if (lost.state !== "running" || lost.worker !== worker) continue;
    const { attempt } = lost;
    linger(lost, { next, lingering }, now);
    lost.worker = null;
    lost.started = null;
    lost.granted = null;
    lost.state =
      attempt - (lost.preempted == null ? 0 : 1) >= 2 ? "done" : "queued";
    lost.queued = now;
    lost.requeued = now;
    lost.reservation = newReservation();
  }
}

function isBesideOld(
  { id }: Sim,
  { lingering, preemptedAt }: Lost,
  now: number,
): boolean {
  return lingering.some(
    (old) =>
      old.id === id &&
      old.until > now &&
      now - old.since < FENCE_BOUND &&
      !preemptedAt.has(attemptKey(old)),
  );
}

function inUse(
  jobs: Array<Sim>,
  workers: Array<Worker>,
  lost: Lost,
  now: number,
): Array<Job> {
  const reports = new Map<string, Array<Reported>>();
  for (const { name: worker } of workers)
    reports.set(worker, [
      ...jobs.filter(
        (running) => running.state === "running" && running.worker === worker,
      ),
      ...lost.lingering.filter(
        (old) => old.worker === worker && old.until > now,
      ),
    ]);
  const byId = new Map(jobs.map((held) => [held.id, held]));
  return [
    ...jobs.filter(
      (live) => live.state !== "done" && !isBesideOld(live, lost, now),
    ),
    ...heldAttempts(
      workers,
      reports,
      lost.preemptedAt,
      (id) => byId.get(id) ?? null,
      now,
    ),
  ];
}

function overbooked(
  jobs: Array<Sim>,
  worker: Worker,
  { lingering, preemptedAt }: Lost,
  now: number,
): string | null {
  const old = lingering.filter(
    ({ worker: host, until }) => host === worker.name && until > now,
  );
  const running = jobs.filter(
    (live) => live.state === "running" && live.worker === worker.name,
  );
  const started = running.filter((live) => live.started === now);
  if (old.length === 0 || started.length === 0) return null;
  const at = `${name(started[0] ?? running[0] ?? jobs[0]!)} started on ${worker.name} beside ${old.map(({ id }) => `the old attempt of job ${id}`).join(", ")}, so`;
  const own = started.find(({ id }) => old.some((held) => held.id === id));
  if (own != null)
    return `${name(own)} started on ${worker.name} beside its own old attempt`;
  const taken = running.length + old.length;
  if (taken > worker.slots)
    return `${at} ${taken} run in ${worker.slots} slots`;
  const agents = [...running, ...old].filter(
    ({ id }) => jobs.find((held) => held.id === id)?.class !== "gate",
  ).length;
  const open = worker.slots - gateSlotsOf(worker);
  if (started.some((live) => live.class !== "gate") && agents > open)
    return `${at} ${agents} agent jobs run in the ${open} slots the gate leaves`;
  let memory = 0;
  for (const { granted } of running) memory += granted ?? 0;
  for (const held of old)
    if (now - (preemptedAt.get(attemptKey(held)) ?? now) <= PREEMPT_BOUND)
      memory += held.memory;
  if (memory > worker.capacity)
    return `${at} they hold ${memory} of ${worker.capacity} MB`;
  const devices = [...running, ...old].flatMap(
    ({ id }) => jobs.find((held) => held.id === id)?.devices ?? [],
  );
  const wanted = started.flatMap((live) => live.devices);
  for (const device of wanted) {
    const leases = devices.filter((leased) => leased === device).length;
    const count = worker.devices[device]?.count ?? 0;
    if (leases > count)
      return `${at} ${leases} hold ${device}, which takes ${count}`;
  }
  return null;
}

function dispatch(
  jobs: Array<Sim>,
  worker: Worker,
  lost: Lost,
  now: number,
): string | null {
  const role = worker.dims.role;
  if (role == null && worker.slots - gateSlotsOf(worker) < 2)
    return `${worker.name} keeps ${gateSlotsOf(worker)} of its ${worker.slots} slots for the gate, leaving no room for both an agent job and a device job`;
  const current = inUse(jobs, [worker], lost, now);
  const queued = current.filter(({ state }) => state === "queued");
  const decision = decide(worker, current, now, { isDrained: false });
  const costlier = costlierVictims(worker, current, decision, now);
  if (costlier != null) return costlier;
  const started = jobs.find(({ id }) => id === decision.job?.id);
  if (role != null) {
    const isFree = current.every(
      (other) => !(other.state === "running" && other.worker === worker.name),
    );
    const waiting = queued.find((other) => other.dims.role === role);
    if (started != null && started.dims.role !== role)
      return `${name(started)} took ${worker.name}'s slot, which only role=${role} jobs may hold`;
    if (isFree && waiting != null && started == null)
      return `${name(waiting)} waited on ${worker.name}'s free slot`;
  }
  if (started != null) {
    const found = passing(
      started,
      worker,
      queued,
      current.filter(({ state }) => state !== "queued"),
      decision,
      now,
    );
    if (found != null) return found;
  }
  const again = requeue(jobs, decision, lost, now);
  if (again != null) return again;
  if (started == null) return null;
  started.state = "running";
  started.worker = worker.name;
  started.started = now;
  started.attempt += 1;
  started.granted = decision.memory;
  started.given = decision.given;
  return overbooked(jobs, worker, lost, now);
}

function movesOf(jobs: Array<Sim>): number {
  let moves = 0;
  for (const { attempt, preempted } of jobs)
    moves += attempt + (preempted == null ? 0 : 1);
  return moves;
}

function dispatchAll(
  jobs: Array<Sim>,
  worker: Worker,
  lost: Lost,
  now: number,
): string | null {
  let before = -1;
  while (movesOf(jobs) !== before) {
    before = movesOf(jobs);
    const found = dispatch(jobs, worker, lost, now);
    if (found != null) return found;
  }
  return null;
}

function step(
  jobs: Array<Sim>,
  isInflated: boolean,
  lost: Lost,
  now: number,
): string | null {
  for (const done of jobs)
    if (
      done.state === "running" &&
      now - (done.started ?? now) >= done.duration
    )
      done.state = "done";
  const workers = hosts(now, isInflated);
  for (const worker of workers) {
    if (!isOnline(worker, now)) continue;
    const found = dispatchAll(jobs, worker, lost, now);
    if (found != null) return found;
  }
  return checkBounds(jobs, workers, lost, now);
}

function streamPart(next: () => number, id: number, now: number): Sim {
  const isMac = next() < 0.5;
  return job(
    id,
    now,
    "gate",
    isMac ? "fast mac" : "fast linux",
    isMac ? "darwin" : "linux",
    isMac ? 8000 : 13_000,
    between(next, 90, 400),
  );
}

function simulate(
  seed: number,
  isInflated: boolean,
  isLosing = false,
): string | null {
  const next = random(seed);
  const streamNext = random(seed ^ 0x5b_d1_e9_95);
  const every = streamNext() < 0.5 ? between(streamNext, 120, 420) : 0;
  const jobs: Array<Sim> = [];
  const lost: Lost = {
    next: random(seed ^ 0x1b_56_c4_e9),
    lingering: [],
    preemptedAt: new Map(),
    isLosing,
  };
  for (let tick = 0; tick <= HORIZON; tick += TICK) {
    const now = seconds(tick);
    if (tick <= ARRIVALS) jobs.push(...arrivals(next, jobs.length + 1, now));
    if (every > 0 && tick <= ARRIVALS && tick % every < TICK)
      jobs.push(streamPart(streamNext, jobs.length + 1, now));
    if (isLosing) lapse(jobs, lost, now);
    const found = step(jobs, isInflated, lost, now);
    if (found != null) return `seed ${seed} at ${tick} s: ${found}`;
  }
  const stuck = jobs.find(({ state }) => state === "queued");
  return stuck == null ? null : `seed ${seed}: ${name(stuck)} never started`;
}

function slotViolation(): string | null {
  for (let slots = 1; slots <= 8; slots++)
    for (let gateSlots = 0; gateSlots <= 8; gateSlots++) {
      const agents = slots - gateSlotsOf({ slots, gateSlots } as Worker);
      if (agents < Math.min(slots, slots >= 3 ? 2 : 1))
        return `a host with ${slots} slots and ${gateSlots} asked for its gate keeps ${agents} that gate parts can't hold`;
    }
  return null;
}

function withPlant<T>(plant: string, read: () => T): T {
  const previous = process.env.NATIVIUM_SCHEDULER_PLANT;
  process.env.NATIVIUM_SCHEDULER_PLANT = plant;
  try {
    return read();
  } finally {
    if (previous == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
    else process.env.NATIVIUM_SCHEDULER_PLANT = previous;
  }
}

function firstViolation(plant: string, from = 1): string | null {
  return withPlant(plant, () => {
    const slot = slotViolation();
    if (slot != null) return slot;
    for (let tried = 0; tried < SEEDS; tried++) {
      const seed = ((from - 1 + tried) % SEEDS) + 1;
      const found =
        simulate(seed, false) ??
        simulate(seed, true) ??
        simulate(seed, false, true);
      if (found != null) return found;
    }
    return null;
  });
}

function heldOn(away: number, isPreempted: boolean): Array<Job> {
  const old = job(1, 0, "device", "suite", "linux", 7300, 60, ["sn-android"]);
  const reported = { id: 1, attempt: 1, memory: 7300 };
  return heldAttempts(
    hosts(0, false),
    new Map([["muktedir", [reported]]]),
    new Map(isPreempted ? [[attemptKey(reported), 0]] : []),
    () => ({ ...old, attempt: 1, live: 7000 }),
    seconds(away),
  );
}

function muktedir(): Worker {
  const worker = hosts(0, false).find((host) => host.name === "muktedir");
  if (worker == null) throw new Error("the model has no muktedir");
  return worker;
}

function besideShrunkPart(held: Array<Job>): string | null | undefined {
  const part = "fast linux";
  const worker = {
    ...muktedir(),
    lends: false,
    estimates: { [part]: 13_500 },
    floors: { [part]: 6000 },
  };
  const gate = job(3, 0, "gate", part, "linux", 13_500, 60);
  const plain = held.map((old) => ({ ...old, isLent: false }));
  for (let granted = 1000; granted < worker.capacity; granted += 500) {
    const fast: Job = {
      ...job(2, 0, "fast", part, "linux", granted, 60),
      state: "running",
      worker: worker.name,
      started: 0,
      granted,
    };
    if (
      blocker(gate, worker, [fast], 0) == null &&
      blocker(gate, worker, [fast, ...plain], 0) != null
    )
      return blocker(gate, worker, [fast, ...held], 0);
  }
  return undefined;
}

describe("the scheduler", () => {
  it("holds an old attempt only while its worker is heard from, and the control that keeps it past the worker's lease holds it on a lost host", ({
    expect,
  }) => {
    expect(heldOn(60, false)).toHaveLength(1);
    expect(heldOn(180, false)).toHaveLength(0);
    expect(withPlant("held-while-lost", () => heldOn(180, false))).toHaveLength(
      1,
    );
  });

  it("lends a preempted attempt's memory once 30 s have passed, whatever it last used, while its device stays held, so a gate part that can start smaller beside a fast part still does, and the controls that never lend it, that count its last use, and that keep the part from shrinking beside it each show", ({
    expect,
  }) => {
    const heldMemory = (away: number, isPreempted = true): Array<number> =>
      heldOn(away, isPreempted).map((old) => heldBy(old, muktedir()));
    expect(heldMemory(30)).toEqual([7300]);
    expect(heldMemory(31)).toEqual([0]);
    expect(heldMemory(31, false)).toEqual([7300]);
    expect(heldOn(31, true)[0]?.devices).toEqual(["sn-android"]);
    expect(withPlant("unbounded-release", () => heldMemory(31))).toEqual([
      7300,
    ]);
    expect(withPlant("stale-live", () => heldMemory(31))).toEqual([7000]);
    expect(besideShrunkPart(heldOn(31, true))).toBeNull();
    expect(
      withPlant("lent-beside-kept", () => besideShrunkPart(heldOn(31, true))),
    ).toMatch(/doesn't fit beside/);
  });

  it("counts an old attempt beside a part that asks for more memory, its own old attempt included, and the control that regrants over it doesn't", ({
    expect,
  }) => {
    const part: Job = {
      ...job(1, 0, "fast", "fast linux", "linux", 4000, 60),
      state: "running",
      worker: "muktedir",
      attempt: 2,
    };
    const beside = (): Array<Job> =>
      besideOn(part, muktedir(), [part, ...heldOn(60, false)]);
    expect(beside().map(({ attempt }) => attempt)).toEqual([1]);
    expect(withPlant("regrant-over-held", beside)).toEqual([]);
  });

  it("starts every reserved job by its bound, which a gate or an attempt still being stopped extends only by the time it holds the room the job needs and which never passes the job's wait from submission, ends every job still queued at that ceiling and none before it, preempts a background job that holds a reserved job's room, lets no later job pass a reserved one outside the slot rule, preempts for a gate part the set of agent jobs that loses the least work, keeps at least one slot gate parts can't hold on every host and two on a host with three or more, while a one-slot role=gate host runs only gate batches, each at once when its slot is free, across 300 seeded mixes of gate bursts, fast parts, device leases, and background jobs on Karger's and muktedir's configs, half of them under a stream of gate parts every 2 to 7 minutes and all with a phone that keeps disconnecting, with measured and inflated data, and again with hosts that lose their link while old attempts live on for 10 s to 40 minutes, whose devices, memory, and slots go to no other job and whose time in a reserved job's room extends its bound, and each control that breaks one of those rules is caught by the rule it breaks", ({
    expect,
  }) => {
    expect(firstViolation("")).toBeNull();
    for (const { plant, caught, from } of CONTROLS)
      expect(firstViolation(plant, from), plant).toMatch(caught);
  }, 300_000);
});
