import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { cluster, didHappen } from "./scheduler-fixture.ts";

async function stalledWithClients(
  plant: string,
): Promise<{ live: string; gone: string; log: string }> {
  const scheduler = await cluster(plant);
  const stateOf = (run: { output: () => string }): string => {
    const id = /scheduler: job (\d+) /.exec(run.output())?.[1];
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
      { readOnly: true },
    );
    const row = db
      .prepare("SELECT state FROM jobs WHERE id = ?")
      .get(Number(id));
    db.close();
    return String(row?.state);
  };
  const queued = (): ReturnType<typeof scheduler.run> =>
    scheduler.run(["--dim", "pool=later", "--", "echo", "ran"]);
  const live = queued();
  const gone = queued();
  await didHappen(
    () =>
      live.output().includes("scheduler: waiting") &&
      gone.output().includes("scheduler: waiting"),
    30_000,
  );
  gone.child.kill("SIGKILL");
  await scheduler.pause(2000);
  await didHappen(() => stateOf(gone) === "done", 30_000);
  const seen = live.output().length;
  await didHappen(
    () => live.output().length > seen || stateOf(live) === "done",
    30_000,
  );
  const file = path.join(scheduler.root, "coordinator.log");
  const result = {
    live: stateOf(live),
    gone: stateOf(gone),
    log: existsSync(file) ? readFileSync(file, "utf8") : "",
  };
  live.child.kill("SIGKILL");
  scheduler.stop();
  return result;
}

describe("a stalled coordinator", () => {
  it("counts none of its stall against a client, so a queued job whose client is alive stays queued while one whose client is gone is canceled, and logs the stall as a problem; the control that judges leases by the stalled clock cancels both", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stalledWithClients(""),
      stalledWithClients("no-pause-grace"),
    ]);
    expect(kept).toMatchObject({ live: "queued", gone: "done" });
    expect(kept.log).toMatch(
      /scheduler: problem: the coordinator's loop stalled \d+\.\d s/,
    );
    expect(planted).toMatchObject({ live: "done", gone: "done" });
  });
});
