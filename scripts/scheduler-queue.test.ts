import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import {
  batches,
  cluster,
  didHappen,
  gateDriver,
  within,
} from "./scheduler-fixture.ts";

async function gatesTogether(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root);
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const rest: Array<ReturnType<typeof scheduler.gate>> = [];
  for (const head of ["h2", "h3"]) {
    const gate = scheduler.gate(head, driver);
    rest.push(gate);
    await didHappen(
      () => gate.output().includes("queued for the gate"),
      10_000,
    );
  }
  await Promise.all(
    [first, ...rest].map(async ({ done }) => within(done, 30_000)),
  );
  scheduler.stop();
  return batches(scheduler.root);
}

async function didGatesOverlap(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 2 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const second = scheduler.gate("h2", driver);
  await Promise.all([first.done, second.done]);
  scheduler.stop();
  return existsSync(path.join(scheduler.root, "overlaps"));
}

async function clientLeftQueue(
  plant: string,
): Promise<{ exit: number | null; output: string; batches: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 3 });
  const first = scheduler.gate("h1", driver);
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const leaving = scheduler.gate("h2", driver);
  const staying = scheduler.gate("h3", driver);
  await didHappen(
    () => leaving.output().includes("queued for the gate"),
    10_000,
  );
  await didHappen(
    () => staying.output().includes("queued for the gate"),
    10_000,
  );
  leaving.child.kill("SIGTERM");
  const exit = await within(staying.done, 30_000);
  await within(first.done, 10_000);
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
    `while [ ! -e '${release}' ]; do sleep 0.05; done`,
  ]);
  await didHappen(() => scheduler.status().includes(" running "));
  const reserved = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  const ended = { value: false };
  void reserved.done.then(() => {
    ended.value = true;
  });
  let status = "";
  await didHappen(() => {
    status = scheduler.status();
    return status.includes("reserved; waits for job") || ended.value;
  });
  await didHappen(() => {
    for (const [, waited] of reserved
      .output()
      .matchAll(/scheduler: waiting (\d+) s/g))
      if (Number(waited) > 40) return true;
    return ended.value;
  });
  writeFileSync(release, "");
  const exit = await reserved.done;
  await holder.done;
  scheduler.stop();
  return { exit, output: reserved.output(), status };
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
    await didHappen(() => gate.output().includes(state), 10_000);
  };
  const withdraw = async (head: string): Promise<number | null> =>
    within(scheduler.withdraw(head).done, 15_000);
  await queue("h0", "in gate batch job");
  for (const head of ["h1", "h2", "h3"])
    await queue(head, "queued for the gate");
  await withdraw("h0");
  await didHappen(
    () => gates.get("h1")?.output().includes("in gate batch job") ?? false,
    10_000,
  );
  await queue("h4", "queued for the gate");
  await withdraw("h2");
  await withdraw("h4");
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  await didHappen(
    () => existsSync(path.join(scheduler.root, "started")),
    10_000,
  );
  const late = scheduler.withdraw("h3");
  const exit = await within(late.done, 15_000);
  const running = { exit, output: late.output() };
  const ended = ["h0", "h2", "h4", "h1", "h3"].map(
    (head) => gates.get(head) ?? null,
  );
  const exits = await Promise.all(
    ended.map(async (gate) =>
      gate == null ? null : within(gate.done, 30_000),
    ),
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

  it("keeps a job that holds its host's reservation queued past its queue limit until the job it waits on reaches its run limit, so it starts when that job ends, and the control that expires it at the queue limit fails it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reservedBehind(""),
      reservedBehind("reserved-expires"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("ran\n");
    expect(kept.status).toMatch(
      /reserved; waits for job 1, at most until \d{4}-/,
    );
    expect(planted.exit).toBe(75);
    expect(planted.output).toContain("waited 40 s without starting");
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
      didGatesOverlap(""),
      didGatesOverlap("two-batches"),
    ]);
    expect(kept).toBe(false);
    expect(planted).toBe(true);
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
