import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  batches,
  cluster,
  didHappen,
  gateDriver,
  mayRunOut,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function gatesTogether(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root);
  const first = scheduler.gate("h1", driver);
  await reached(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
    () => scheduler.status(),
  );
  const rest: Array<ReturnType<typeof scheduler.gate>> = [];
  for (const head of ["h2", "h3"]) {
    const gate = scheduler.gate(head, driver);
    rest.push(gate);
    await reached(
      () => gate.output().includes("queued for the gate"),
      10_000,
      gate.output,
    );
  }
  await Promise.all([first, ...rest].map(async (run) => within(run, 30_000)));
  scheduler.stop();
  return batches(scheduler.root);
}

async function gateOverlap(
  plant: string,
): Promise<{ overlapped: boolean; exits: Array<number> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 2 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await reached(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
    first.output,
  );
  const second = scheduler.gate("h2", driver);
  const exits = await Promise.all([first.done, second.done]);
  scheduler.stop();
  return {
    overlapped: existsSync(path.join(scheduler.root, "overlaps")),
    exits,
  };
}

async function clientLeftQueue(
  plant: string,
): Promise<{ exit: number | null; output: string; batches: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await reached(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
    () => scheduler.status(),
  );
  const leaving = scheduler.gate("h2", driver);
  const staying = scheduler.gate("h3", driver);
  await reached(
    () => leaving.output().includes("queued for the gate"),
    10_000,
    leaving.output,
  );
  await reached(
    () => staying.output().includes("queued for the gate"),
    10_000,
    staying.output,
  );
  leaving.child.kill("SIGTERM");
  const exit = await within(staying, 30_000);
  await within(first, 10_000);
  scheduler.stop();
  return { exit, output: staying.output(), batches: batches(scheduler.root) };
}

async function reservedBehind(
  plant: string,
): Promise<{ exit: number | null; output: string; status: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { slots: 1 });
  const release = path.join(scheduler.root, "release");
  const holder = scheduler.run([
    "--limit",
    "200",
    "--",
    "sh",
    "-c",
    `echo started; while [ ! -e '${release}' ]; do sleep 0.05; done`,
  ]);
  await reached(
    () => holder.output().includes("started\n"),
    60_000,
    holder.output,
  );
  const reserved = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  const ended = { value: false };
  void reserved.done.then(() => {
    ended.value = true;
  });
  let status = "";
  await reached(
    () => {
      status = scheduler.status();
      return status.includes("reserved; waits for job") || ended.value;
    },
    60_000,
    () => scheduler.status(),
  );
  await reached(
    () => {
      for (const [, waited] of reserved
        .output()
        .matchAll(/scheduler: waiting (\d+) s/g))
        if (Number(waited) > 40) return true;
      return ended.value;
    },
    60_000,
    () => scheduler.status(),
  );
  writeFileSync(release, "");
  const exit = await reserved.done;
  await holder.done;
  scheduler.stop();
  return { exit, output: reserved.output(), status };
}

async function started(held: Run): Promise<void> {
  await reached(() => held.output().includes("started\n"), 60_000, held.output);
}

async function heldByBackground(
  plant: string,
  { slots, held, isFull }: { slots: number; held: number; isFull: boolean },
): Promise<{ exit: number | null; output: string; holder: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { slots, memory: 1000 });
  const holder = scheduler.run([
    "--class",
    "background",
    "--mem",
    String(held),
    "--label",
    "holder",
    "--",
    "sh",
    "-c",
    "echo started; sleep 60",
  ]);
  await started(holder);
  const beside = isFull
    ? scheduler.run([
        "--mem",
        "100",
        "--",
        "sh",
        "-c",
        "echo started; sleep 60",
      ])
    : null;
  if (beside != null) await started(beside);
  const reserved = scheduler.run([
    "--mem",
    "500",
    "--wait",
    "100",
    "--",
    "echo",
    "ran",
  ]);
  const exit = await within(reserved, 20_000);
  reserved.child.kill("SIGKILL");
  beside?.child.kill("SIGKILL");
  holder.child.kill("SIGTERM");
  await holder.done;
  scheduler.stop();
  return { exit, output: reserved.output(), holder: holder.output() };
}

async function reservedOnOneSlot(
  plant: string,
): Promise<{ order: Array<string>; exits: Array<number>; holder: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { slots: 1 });
  const release = path.join(scheduler.root, "release");
  const order = path.join(scheduler.root, "order");
  const holder = scheduler.run([
    "--class",
    "background",
    "--",
    "sh",
    "-c",
    `echo started; while [ ! -e '${release}' ]; do sleep 0.05; done; echo holder >> '${order}'`,
  ]);
  await started(holder);
  const next = (klass: string, name: string) =>
    scheduler.run([
      "--class",
      klass,
      "--wait",
      "400",
      "--",
      "sh",
      "-c",
      `echo ${name} >> '${order}'`,
    ]);
  const reserved = next("background", "reserved");
  await reached(
    () =>
      scheduler.status().includes("reserved; waits for job") ||
      existsSync(order),
    60_000,
    () => scheduler.status(),
  );
  const rival = next("fast", "rival");
  await reached(
    () => {
      for (const [, waited] of reserved
        .output()
        .matchAll(/scheduler: waiting (\d+) s/g))
        if (Number(waited) > 240) return true;
      return existsSync(order);
    },
    60_000,
    () => scheduler.status(),
  );
  writeFileSync(release, "");
  const exits = await Promise.all([holder.done, reserved.done, rival.done]);
  scheduler.stop();
  return {
    order: readFileSync(order, "utf8").trim().split("\n"),
    exits,
    holder: holder.output(),
  };
}

async function withdrawn(
  plant: string,
): Promise<{
  batches: Array<string>;
  exits: Array<number | null>;
  outputs: Array<string>;
  running: { exit: number | null; output: string };
}> {
  const scheduler = await cluster(plant);
  const driver = gateDriver(scheduler.root);
  const gates = new Map<string, ReturnType<typeof scheduler.gate>>();
  const queue = async (head: string, state: string): Promise<void> => {
    const gate = scheduler.gate(head, driver);
    gates.set(head, gate);
    await reached(() => gate.output().includes(state), 10_000, gate.output);
  };
  const withdraw = async (head: string): Promise<number | null> =>
    within(scheduler.withdraw(head), 15_000);
  await queue("h0", "in gate batch job");
  for (const head of ["h1", "h2", "h3"])
    await queue(head, "queued for the gate");
  await withdraw("h0");
  await mayRunOut(
    "the control's withdrawal does nothing, so h1 stays in its first batch or the queue",
    didHappen(
      () => gates.get("h1")?.output().includes("in gate batch job") ?? false,
      10_000,
    ),
  );
  await queue("h4", "queued for the gate");
  await withdraw("h2");
  await withdraw("h4");
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  await reached(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
    () => scheduler.status(),
  );
  const late = scheduler.withdraw("h3");
  const exit = await within(late, 15_000);
  const running = { exit, output: late.output() };
  const ended = ["h0", "h2", "h4", "h1", "h3"].map(
    (head) => gates.get(head) ?? null,
  );
  const exits = await Promise.all(
    ended.map(async (gate) => (gate == null ? null : within(gate, 30_000))),
  );
  scheduler.stop();
  return {
    batches: batches(scheduler.root),
    exits,
    outputs: ended.map((gate) => gate?.output() ?? ""),
    running,
  };
}

describe("the scheduler", () => {
  it("withdraws a head from the gate queue or from a batch that hasn't started, so the batch gates the rest without it and an emptied batch is canceled, refuses one whose batch has started its merge, and the control that answers a withdrawal without acting gates every head", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      withdrawn(""),
      withdrawn("withdraw-keeps-heads"),
    ]);
    expect(kept.batches).toEqual(["h1 h3"]);
    expect(kept.exits).toEqual([125, 125, 125, 0, 0]);
    expect(kept.outputs[1]).toMatch(
      /withdrawn by \S[^\s@]*@\S+: h2 left the gate queue without being gated/,
    );
    expect(kept.running.exit).toBe(2);
    expect(kept.running.output).toMatch(
      /refused: h3 is in gate batch job \d+, which started its merge on driver/,
    );
    expect(planted.batches.join(" ")).toBe("h0 h1 h2 h3 h4");
    expect(planted.exits).toEqual([0, 0, 0, 0, 0]);
  }, 120_000);

  it("ends a reserved job at its wait from submission while the job it waits on still runs within its run limit, as an infrastructure failure naming that job and how long it held, and the control without the ceiling keeps it queued until it starts", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reservedBehind(""),
      reservedBehind("wait-bound"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /waited 40 s without starting: reserved; waits for job 1, at most until \d{4}-.*; held by job 1 \(fast <command>\) for \d+ s; rerun later/,
    );
    expect(kept.status).toMatch(
      /reserved; waits for job 1, at most until \d{4}-/,
    );
    expect(planted.exit, planted.output).toBe(0);
    expect(planted.output).toContain("ran\n");
  });

  it.for([
    {
      room: "memory",
      slots: 3,
      held: 800,
      isFull: false,
      blocked: /500 MB doesn't fit beside 800 of /,
    },
    {
      room: "slot, with memory to spare",
      slots: 2,
      held: 100,
      isFull: true,
      blocked: /all 2 slots are taken by job 1/,
    },
  ])(
    "preempts a background job that holds a reserved job's $room once the job has waited half its wait, so the reserved job starts, and the control that leaves the background job running fails the reserved job at its wait naming it",
    async ({ slots, held, isFull, blocked }, { expect }) => {
      const [kept, planted] = await Promise.all([
        heldByBackground("", { slots, held, isFull }),
        heldByBackground("no-reserved-preempt", { slots, held, isFull }),
      ]);
      expect(planted.output).toMatch(blocked);
      expect(kept.exit, kept.output).toBe(0);
      expect(kept.output).toContain("ran\n");
      expect(kept.holder).toMatch(
        /preempted on w1-host after \d+ s for job \d+ \(fast <command>\), which has waited past half its 100 s wait and needs the room it held: requeued/,
      );
      expect(planted.exit, planted.output).toBe(75);
      expect(planted.output).toMatch(
        /waited 100 s without starting: .*; held by job 1 \(background holder\) for \d+ s/,
      );
    },
  );

  it("leaves another agent's job running on a one-slot worker however long a reserved job waits, and starts the reserved job next, ahead of a fast job, once the slot frees; the control with the rule for wider workers stops the running job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reservedOnOneSlot(""),
      reservedOnOneSlot("reserved-stops-one-slot"),
    ]);
    expect(kept.exits, kept.holder).toEqual([0, 0, 0]);
    expect(kept.holder).not.toContain("preempted");
    expect(kept.order).toEqual(["holder", "reserved", "rival"]);
    expect(planted.exits, planted.holder).toEqual([0, 0, 0]);
    expect(planted.holder).toMatch(
      /preempted on w1-host after \d+ s for job 2/,
    );
    expect(planted.order[0]).toBe("reserved");
  });

  it("preempts for a reserved job on a host whose worker reports every slot taken, and the control that asks only a worker with a free slot leaves the background job running until the reserved job's wait ends", async ({
    expect,
  }) => {
    const planted = await heldByBackground("preempt-needs-free-slot", {
      slots: 2,
      held: 100,
      isFull: true,
    });
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toMatch(/all 2 slots are taken by job 1/);
    expect(planted.holder).not.toContain("preempted");
  });

  it("batches every head queued while a gate batch runs into the next batch, and the control that batches one head at a time runs three batches", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      gatesTogether(""),
      gatesTogether("batch-per-head"),
    ]);
    expect(kept).toEqual(["h1", "h2 h3"]);
    expect(planted).toEqual(["h1", "h2", "h3"]);
  });

  it("never starts a second gate batch beside a running one, even on a driver with a free slot, and the control that allows two runs them together", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      gateOverlap(""),
      gateOverlap("two-batches"),
    ]);
    expect(kept.exits).toEqual([0, 0]);
    expect(kept.overlapped).toBe(false);
    expect(planted.exits).toEqual([0, 0]);
    expect(planted.overlapped).toBe(true);
  });

  it("takes a head whose client stopped out of the gate queue and leaves the other queued heads, and the control that drops the whole queue drops them too", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      clientLeftQueue(""),
      clientLeftQueue("drop-queue"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("landed h3");
    expect(kept.batches).toEqual(["h1", "h3"]);
    expect(planted.exit).toBe(75);
    expect(planted.output).toContain("left the gate queue");
    expect(planted.batches).toEqual(["h1"]);
  });
});
