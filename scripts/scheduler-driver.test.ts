import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  batches,
  cluster,
  committedRepo,
  didHappen,
  gateDriver,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function roleOnly(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  const run = scheduler.run(["--wait", "40", "--", "echo", "ran"]);
  const exit = await within(run, 20_000);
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
  await reached(
    () => existsSync(path.join(scheduler.root, "hung")),
    10_000,
    () => scheduler.status(),
  );
  first.kill("SIGKILL");
  await scheduler.worker("d2", { dims: "role=gate", slots: 1 });
  const exit = await within(run, 50_000);
  scheduler.stop();
  return { exit, output: run.output(), batches: batches(scheduler.root) };
}

async function clientGone(
  plant: string,
): Promise<{ exit: number | null; results: Array<string> }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("d1", { dims: "role=gate", slots: 1 });
  const driver = gateDriver(scheduler.root, { seconds: 6 });
  const run = scheduler.gate("h1", driver, 300);
  if (
    !(await didHappen(
      () => existsSync(path.join(scheduler.root, "started")),
      10_000,
    ))
  )
    throw new Error(`the gate driver never started its batch: ${run.output()}`);
  run.child.kill("SIGKILL");
  const read = (): Array<{
    state: string;
    exit: number | null;
    result: string | null;
  }> => {
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
      { readOnly: true },
    );
    const rows = db
      .prepare("SELECT state, exit, result FROM heads ORDER BY id")
      .all() as Array<{
      state: string;
      exit: number | null;
      result: string | null;
    }>;
    db.close();
    return rows;
  };
  const deadline = Date.now() + 20_000;
  let results = read();
  while (
    Date.now() < deadline &&
    results.some(({ state }) => state !== "done")
  ) {
    await delay(200);
    results = read();
  }
  scheduler.stop();
  return {
    exit: results[0]?.exit ?? null,
    results: results.map(({ result }) => result ?? ""),
  };
}

async function stagedPast(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("driver", { dims: "role=gate", slots: 1 });
  await scheduler.worker("w1");
  for (const name of ["driver", "w1"])
    rmSync(path.join(scheduler.root, name, "mirror.git"), {
      recursive: true,
      force: true,
    });
  const repo = committedRepo(scheduler.root);
  const run = scheduler.run(["--checkout", "repo", "--", "true"], {
    CWD: repo,
  });
  await within(run, 30_000);
  scheduler.stop();
  return run.output();
}

describe("the scheduler", () => {
  it("never stages an agent job's snapshot to a role=gate worker, and names git's own error when a push fails, and the controls that stage to the gate worker and keep only git's last lines show both", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stagedPast(""),
      stagedPast("stage-role,push-tail"),
    ]);
    expect(kept).toContain("pushing the snapshot");
    expect(kept).toMatch(/w1-host: fatal: .*mirror\.git/);
    expect(kept).not.toContain("driver-host");
    expect(planted).toContain("driver-host");
    expect(planted).toMatch(
      /pushing the snapshot .* failed on every matching host .*w1-host: \S/,
    );
    expect(planted).not.toMatch(/w1-host: fatal: .*mirror\.git/);
  });

  it("keeps a running gate batch through its client's death, so its heads land and their results stay in the ledger, and the control that lets the batch lapse with its client stops it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      clientGone(""),
      clientGone("batch-lapses"),
    ]);
    expect(kept.exit).toBe(0);
    expect(kept.results).toEqual(["landed h1"]);
    expect(planted.exit).toBe(75);
    expect(planted.results).toHaveLength(1);
    expect(planted.results[0]).toMatch(
      /h1's client lost its link to the coordinator .* so it left the gate queue/,
    );
  });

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
    expect(kept.output).toContain("no worker has these dimensions");
    expect(kept.output).not.toMatch(/^ran$/m);
    expect(planted.exit).toBe(0);
    expect(planted.output).toMatch(/^ran$/m);
  });
});
