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
});
