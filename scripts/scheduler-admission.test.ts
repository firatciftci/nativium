import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  measuredGates,
  within,
} from "./scheduler-fixture.ts";

const CAPACITY = 700;
const RESERVE = 500;

async function clampedEstimate(
  plant: string,
): Promise<{ output: string; estimate: number }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: CAPACITY, parts: `probe=${RESERVE}` });
  const peaks: Array<number> = [];
  for (let round = 0; round < 5; round++) {
    const run = scheduler.run([
      "--mem",
      "100",
      "--label",
      "measured",
      "--",
      process.execPath,
      "-e",
      "const held = Buffer.alloc(300e6, 1); setTimeout(() => held.length, 1500)",
    ]);
    await within(run.done, 20_000);
    peaks.push(Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? 0));
  }
  const run = scheduler.run([
    "--mem",
    "100",
    "--label",
    "measured",
    "--",
    "sh",
    "-c",
    "echo budget=$NATIVIUM_JOB_MEMORY_MB",
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return {
    output: run.output(),
    estimate: Math.ceil(Math.max(...peaks) * 1.1),
  };
}

async function shrunkRoom(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1", {
    memory: 4000,
    parts: "fast mac=1000",
  });
  worker.kill("SIGKILL");
  const run = scheduler.run([
    "--mem",
    "3000",
    "--label",
    "shrunk",
    "--",
    "sh",
    "-c",
    "echo budget=$NATIVIUM_JOB_MEMORY_MB",
  ]);
  await didHappen(() => /^scheduler: job \d+ /m.test(run.output()), 10_000);
  await scheduler.worker("w1", { memory: 4000, parts: "fast mac=2000" });
  await within(run.done, 20_000);
  scheduler.stop();
  return run.output();
}

async function oversizedGate(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 4000, parts: "fast mac=1000" });
  const run = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "9000",
      "--label",
      "fast unseeded",
      "--",
      "sh",
      "-c",
      "echo budget=$NATIVIUM_JOB_MEMORY_MB",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(run.done, 20_000);
  scheduler.stop();
  return run.output();
}

async function backfilled(
  plant: string,
): Promise<{ started: Array<string>; order: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 8000, slots: 6 });
  const order = path.join(scheduler.root, "order");
  const release = path.join(scheduler.root, "release");
  const held = `while [ ! -f ${release} ]; do sleep 0.1; done`;
  const job = (
    label: string,
    memory: number,
    command: string,
    extra: Array<string> = [],
  ): Run =>
    scheduler.run([
      ...extra,
      "--mem",
      String(memory),
      "--label",
      label,
      "--",
      "sh",
      "-c",
      `echo ${label} >> ${order}; ${command}`,
    ]);
  const lines = (): Array<string> =>
    existsSync(order) ? readFileSync(order, "utf8").trim().split("\n") : [];
  const holder = job("holder", 4000, held, [
    "--class",
    "device",
    "--limit",
    "600",
  ]);
  await didHappen(() => lines().includes("holder"), 10_000);
  const head = job("head", 4500, "true", ["--class", "background"]);
  await didHappen(() => head.output().includes("waiting"), 10_000);
  const isSettled = async (label: string, run: Run): Promise<boolean> =>
    didHappen(
      () =>
        lines().includes(label) ||
        run.output().includes(plant === "" ? "would start later" : "waiting"),
      10_000,
    );
  await isSettled(
    "fits",
    job("fits", 1000, `while ! grep -qx head ${order}; do sleep 0.1; done`, [
      "--class",
      "background",
    ]),
  );
  const delays = job("delays", 3000, "true", ["--class", "background"]);
  await isSettled("delays", delays);
  const short = job("short", 3000, "true", [
    "--class",
    "background",
    "--limit",
    "20",
  ]);
  await isSettled("short", short);
  const started = lines();
  writeFileSync(release, "");
  await Promise.all(
    [holder, head, delays, short].map(async ({ done }) => within(done, 20_000)),
  );
  scheduler.stop();
  return { started, order: lines() };
}

async function oversized(
  plant: string,
  wait: Array<string> = [],
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await measuredGates(plant);
  const run = scheduler.run([
    "--class",
    "background",
    "--mem",
    "900",
    "--alone",
    ...wait,
    "--",
    "true",
  ]);
  const exit = await within(run.done, 6000);
  const short = scheduler.run([
    "--class",
    "background",
    "--mem",
    "900",
    "--alone",
    "--limit",
    "60",
    "--",
    "true",
  ]);
  const shortExit = await within(short.done, 6000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit: shortExit === 0 ? exit : -1, output: run.output() };
}

async function sizedFromPeaks(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000 });
  const small = (command: string): Run =>
    scheduler.run([
      "--label",
      "small",
      "--mem",
      "800",
      "--",
      "sh",
      "-c",
      command,
    ]);
  for (let round = 0; round < 5; round++) await small("sleep 0.6").done;
  const file = path.join(scheduler.root, "events");
  const both = [1, 2].map(() =>
    small(`echo start >> ${file}; sleep 1; echo end >> ${file}`),
  );
  await Promise.all(both.map(async (run) => within(run.done, 20_000)));
  scheduler.stop();
  const events = readFileSync(file, "utf8").split("\n");
  return events.indexOf("end");
}

async function detachedPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "group" });
  const held =
    "const held = Buffer.alloc(200e6, 1); setTimeout(() => held.length, 2000)";
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(held)}], { detached: true, stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1))`,
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

describe("the scheduler", () => {
  it("runs a job larger than the room outside the gate's reservation while no gate needs that reservation, whatever its run limit, and the control that holds it whenever it's lent refuses a long one, which the control without the oversized rule lets through", async ({
    expect,
  }) => {
    const kept = await oversized("");
    expect(kept.exit, kept.output).toBe(0);
    const [planted, unheld] = await Promise.all([
      oversized("oversized-while-lent", ["--wait", "40"]),
      oversized("oversized-while-lent,oversized"),
    ]);
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toMatch(
      /900 MB is more than the \d+ MB outside the gate's \d+ MB reservation/,
    );
    expect(unheld.exit, unheld.output).toBe(0);
    expect(unheld.output).not.toMatch(/MB is more than the \d+ MB outside/);
  });

  it("admits a job at the memory its last runs measured rather than the memory it declares, and the control that trusts declarations holds the second job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      sizedFromPeaks(""),
      sizedFromPeaks("declared"),
    ]);
    expect(kept).toBe(2);
    expect(planted).toBe(1);
  });

  it("counts a job's descendants in their own process groups in its peak memory, and the control that counts only the job's group misses them", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      detachedPeak(""),
      detachedPeak("group-peak"),
    ]);
    expect(kept).toBeGreaterThan(200);
    expect(planted).toBeGreaterThanOrEqual(0);
    expect(planted).toBeLessThan(150);
  });

  it("admits an agent job whose measured estimate is over the room outside the gate's reservation at the room, telling it that budget, and the control that keeps the estimate starts it at its full estimate while the reservation is lent", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      clampedEstimate(""),
      clampedEstimate("unclamped"),
    ]);
    expect(kept.estimate).toBeGreaterThan(CAPACITY - RESERVE);
    expect(kept.output).toContain(`budget=${CAPACITY - RESERVE}\n`);
    expect(planted.output).toContain(`budget=${planted.estimate}\n`);
  });

  it("admits a queued agent job at the room outside the gate's reservation when the reservation grows past its request after it was submitted, and the control that keeps its request starts it at its full request while the reservation is lent", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      shrunkRoom(""),
      shrunkRoom("unclamped-shrunk"),
    ]);
    expect(kept).toContain("budget=2000\n");
    expect(planted).toContain("budget=3000\n");
  });

  it("grants a gate part that asks for more than the worker's capacity at most that capacity, and the control grants a 4000 MB worker's gate part 9000 MB", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      oversizedGate(""),
      oversizedGate("gate-over-capacity"),
    ]);
    expect(kept).toContain("budget=4000\n");
    expect(planted).toContain("budget=9000\n");
  });

  it("starts a job past a higher-ranked job that can't start when it doesn't delay that job's start, because the head still fits beside it or it ends first, and holds one that would delay it, and the control without backfill holds them all while the greedy control starts the one that delays it", async ({
    expect,
  }) => {
    const [kept, held, greedy] = await Promise.all([
      backfilled(""),
      backfilled("no-backfill"),
      backfilled("greedy-backfill"),
    ]);
    expect(kept.order).toEqual(["holder", "fits", "short", "head", "delays"]);
    expect(held.started).toEqual(["holder"]);
    expect(greedy.order.indexOf("delays")).toBeLessThan(
      greedy.order.indexOf("head"),
    );
  });
});
