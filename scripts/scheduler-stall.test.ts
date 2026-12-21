import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { cluster, reached } from "./scheduler-fixture.ts";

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
  await reached(
    () =>
      live.output().includes("scheduler: waiting") &&
      gone.output().includes("scheduler: waiting"),
    30_000,
    live.output,
  );
  const file = path.join(scheduler.root, "coordinator.log");
  const stalls = (): number =>
    (existsSync(file) ? readFileSync(file, "utf8") : "").split("loop stalled")
      .length;
  const before = stalls();
  const shown = live.output().length;
  await reached(() => live.output().length > shown, 60_000, live.output);
  gone.child.kill("SIGKILL");
  live.child.kill("SIGSTOP");
  await fetch(`${scheduler.env.NATIVIUM_SCHEDULER_URL}/status`, {
    headers: {
      authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
    },
  });
  await scheduler.pause(2000);
  await reached(
    () => stalls() > before,
    60_000,
    () => scheduler.status(),
  );
  live.child.kill("SIGCONT");
  await reached(
    () => stateOf(gone) === "done",
    60_000,
    () => scheduler.status(),
  );
  const seen = live.output().length;
  await reached(
    () => live.output().length > seen || stateOf(live) === "done",
    60_000,
    live.output,
  );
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
