import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  here,
  order,
  placed,
  within,
} from "./scheduler-fixture.ts";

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
      slots: 3, capacity: 20000, level: 100, seen: now, parts: [], floor: 8000, estimates: { "fast mac": 4000 }, fits: {}, gateSlots: 2, reserve: 12000, reserveSource: "",
    };
    const queued = [job(155, "device", "ios", 15), job(156, "device", "ios", 14), job(171, "gate", "fast mac", 0)];
    const running = [job(167, "fast", "speed", 7, "running")];
    const picked = pick(queued, worker, running, now);
    process.stdout.write(JSON.stringify({ order: queued.toSorted(byRank(now)).map(({ id }) => id), picked: picked?.id ?? null }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { order: Array<number>; picked: number | null };
}

type Queued = [number, string, string, number];

function pickedAmong(
  plant: string,
  {
    slots,
    gateSlots,
    running,
    queued,
  }: {
    slots: number;
    gateSlots: number;
    running: Array<Queued>;
    queued: Array<Queued>;
  },
): number | null {
  const code = `
    const { pick } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const now = Date.now();
    const job = ([id, cls, agent, minutesAgo], state) => ({
      id, class: cls, label: cls, state, dims: { os: "darwin" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
      toolchain: {}, limit: 900, memory: 1000, declared: 1000, command: ["true"], env: {}, nice: 0, wait: 1800,
      worker: state === "queued" ? null : "karger", attempt: state === "queued" ? 0 : 1,
      submitted: now - minutesAgo * 60000, started: state === "queued" ? null : now - minutesAgo * 60000,
      exit: null, uploaded: 0, size: 0, cpu: 0, origin: { host: "serok", user: "u", pid: id, agent }, skipped: [], fitted: true,
    });
    const worker = {
      name: "karger", host: "karger", remote: "", cpus: 12, dims: { os: "darwin" }, toolchain: {}, devices: {}, quarantined: {},
      slots: ${slots}, capacity: 40000, level: 100, seen: now, parts: [], floor: 0, estimates: {}, fits: {}, gateSlots: ${gateSlots}, reserve: 0, reserveSource: "", disk: null, diskFloor: 0,
    };
    const picked = pick(${JSON.stringify(queued)}.map((entry) => job(entry, "queued")), worker, ${JSON.stringify(running)}.map((entry) => job(entry, "running")), now);
    process.stdout.write(JSON.stringify(picked?.id ?? null));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as number | null;
}

const series: Array<Queued> = Array.from({ length: 14 }, (_, index): Queued => [
  600 + index,
  "device",
  "devx",
  13 - index * 0.1,
]);

async function besideGate(
  plant: string,
): Promise<{ running: number; early: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 10_000 });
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
  await didHappen(() => gate.output().includes("started\n"), 10_000);
  const job = [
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
  await didHappen(
    () => read().split("\n").filter(Boolean).length === running,
    10_000,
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
  await didHappen(() => existsSync(agentStarted), 10_000);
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
  await didHappen(() => scheduler.status().includes("fast mac plan"), 10_000);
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
    [agent, plan, part].map(async ({ done }) => within(done, 40_000)),
  );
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

  it("starts one agent fast job beside a running gate and holds the next, and the control without the reserve holds both", async ({
    expect,
  }) => {
    expect(await besideGate("")).toEqual({ running: 1, early: "started\n" });
    expect(await besideGate("no-reserve")).toEqual({ running: 0, early: "" });
  });

  it("keeps a gate job above device jobs aged past ten minutes, so it starts at once on its reserved slot while they wait on the full agent slot, and lets a gate pass a job it can't wait on; the controls that age jobs above the gate and hold a gate behind a skipped job leave it queued", ({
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
  it("starts an agent's fast job at the next release behind another agent's aged 15-job device series, since the last agent slot is kept for fast jobs and the series can't take it; the control without the kept slot starts the series' next job", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 2,
      running: [[599, "device", "devx", 14]] as Array<Queued>,
      queued: [...series, [611, "fast", "validation", 0]] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(611);
    expect(pickedAmong("no-fast-slot", karger)).toBe(600);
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
  it("starts a device job aged past ten minutes before a fresh fast job from another agent, so a device job is never passed over for longer than the aging bound, and the control without aging starts the fast job", ({
    expect,
  }) => {
    const karger = {
      slots: 4,
      gateSlots: 2,
      running: [] as Array<Queued>,
      queued: [
        [900, "device", "devx", 11],
        [901, "fast", "validation", 0],
      ] as Array<Queued>,
    };
    expect(pickedAmong("", karger)).toBe(900);
    expect(pickedAmong("no-aging", karger)).toBe(901);
  });
});
