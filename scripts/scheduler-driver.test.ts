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

async function roleOnly(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const run = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  const exit = await within(run.done, 20_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function driverKilled(
  plant: string,
): Promise<{ exit: number | null; output: string; batches: Array<string> }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("d1", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 0, hangsOnce: true });
  const run = scheduler.gate("h1", driver, 300);
  await didHappen(() => existsSync(path.join(scheduler.root, "hung")), 10_000);
  first.kill("SIGKILL");
  await scheduler.worker("d2", { dims: "role=gate", slots: 1 });
  const exit = await within(run.done, 50_000);
  scheduler.stop();
  return { exit, output: run.output(), batches: batches(scheduler.root) };
}

describe("the scheduler", () => {
  it("puts a killed gate driver's heads back in the queue once its lease lapses, and the next batch tests them, and the control that doesn't requeue leaves the head waiting", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      driverKilled(""),
      driverKilled("no-requeue"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("landed h1");
    expect(kept.batches).toEqual(["h1", "h1"]);
    expect(planted.exit).toBe(75);
    expect(planted.batches).toEqual(["h1"]);
  }, 60_000);

  it("runs only jobs that ask for a worker's role on that worker, and the control that ignores roles runs an ordinary job on the gate driver", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      roleOnly(""),
      roleOnly("shared-role"),
    ]);
    expect(kept.exit).toBe(75);
    expect(kept.output).not.toMatch(/^ran$/m);
    expect(planted.exit).toBe(0);
    expect(planted.output).toMatch(/^ran$/m);
  });
});
