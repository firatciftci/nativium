import { existsSync } from "node:fs";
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
  const holder = scheduler.run(["--limit", "200", "--", "sleep", "4"]);
  await didHappen(() => scheduler.status().includes(" running "), 10_000);
  const reserved = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  let status = "";
  await didHappen(() => {
    status = scheduler.status();
    return status.includes("reserved; waits for job");
  }, 2500);
  const exit = await within(reserved.done, 20_000);
  await within(holder.done, 20_000);
  scheduler.stop();
  return { exit, output: reserved.output(), status };
}

describe("the scheduler", () => {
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
