import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  within,
} from "./scheduler-fixture.ts";

async function restartedWorker(
  plant: string,
  signal: NodeJS.Signals,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "for i in 1 2 3 4 5 6 7 8 9 10; do echo line $i; sleep 0.2; done",
  ]);
  await didHappen(() => run.output().includes("line 1\n"), 10_000);
  worker.kill(signal);
  await delay(500);
  await scheduler.worker("w1");
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function doesTreeOutliveLostCoordinator(plant: string): Promise<boolean> {
  const scale = 0.03;
  const scheduler = await cluster(plant, { scale });
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  scheduler.run(["--", "sh", "-c", `sleep 60 & echo $! $$ > ${file}; wait`]);
  await didHappen(() => pids(file).length === 2, 10_000);
  scheduler.stopCoordinator();
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    (600_000 + 30_000 + 20_000) * scale + 4000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function reopenedOnItsPort(
  plant: string,
): Promise<{ standby: string; exit: number | null; log: string }> {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-standby-"));
  chmodSync(state, 0o555);
  const scheduler = await cluster(plant, { state: path.join(state, "state") });
  const standby = scheduler.status.bind(scheduler);
  let refused = "";
  try {
    refused = standby();
  } catch (error) {
    refused = String(error);
  }
  chmodSync(state, 0o755);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "coordinator.log"), "utf8");
  await didHappen(
    () => log().includes("its ledger opened") || log().includes("EADDRINUSE"),
    10_000,
  );
  try {
    await scheduler.worker("w1");
  } catch {}
  const run = scheduler.run(["--wait", "5", "--", "true"]);
  const exit = await within(run.done, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { standby: refused, exit, log: log() };
}

function jobOf(
  root: string,
): { state: string; worker: string | null } | undefined {
  const db = new DatabaseSync(path.join(root, "state", "ledger.db"));
  const row = db.prepare("SELECT state, worker FROM jobs WHERE id = 1").get();
  db.close();
  return row as { state: string; worker: string | null } | undefined;
}

async function handedToDeadWorker(
  plant: string,
): Promise<{ state: string; worker: string | null } | undefined> {
  const scheduler = await cluster(plant, { scale: 1 });
  const worker = await scheduler.worker("w1");
  worker.kill("SIGKILL");
  await within(
    new Promise((resolve) => {
      worker.on("exit", resolve);
    }),
    5000,
  );
  const run = scheduler.run(["--wait", "30", "--", "true"]);
  await didHappen(() => jobOf(scheduler.root) != null, 5000);
  await delay(1000);
  const job = jobOf(scheduler.root);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return job;
}

describe("the scheduler", () => {
  it("keeps the socket it answered on while its ledger couldn't open and serves on it once the ledger opens, so no other process can take the port in between, and the control that closes the standby socket first loses the port to a process that grabs it in the gap", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reopenedOnItsPort("grab-port-in-gap"),
      reopenedOnItsPort("grab-port-in-gap,standby-closes"),
    ]);
    expect(kept.standby).toMatch(/can't be written/);
    expect(kept.log).toContain(
      "its ledger opened, so it takes work on the socket it held",
    );
    expect(kept.exit).toBe(0);
    expect(planted.log).toContain("EADDRINUSE");
    expect(planted.exit).not.toBe(0);
  }, 60_000);

  it("keeps a job queued when the worker whose long poll is still open was killed, so no job goes to a poll nobody reads and sits as running on a dead worker, as a deploy canary did under load, and the control that dispatches into the closed poll hands it to that worker", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      handedToDeadWorker(""),
      handedToDeadWorker("dispatch-to-closed-poll"),
    ]);
    expect(kept).toEqual({ state: "queued", worker: null });
    expect(planted?.worker).toBe("w1");
  }, 60_000);

  it("stops a job once its worker has lost the coordinator for longer than the job's client waits, and the control without that bound leaves it running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveLostCoordinator(""),
        doesTreeOutliveLostCoordinator("abandon"),
      ]),
    ).toEqual([false, true]);
  }, 90_000);

  it("keeps a job running through a worker restart and streams its whole log once, and the control without the restart grace loses it", async ({
    expect,
  }) => {
    const [killed, stopped, planted] = await Promise.all([
      restartedWorker("", "SIGKILL"),
      restartedWorker("", "SIGTERM"),
      restartedWorker("no-restart-grace", "SIGKILL"),
    ]);
    for (const kept of [killed, stopped]) {
      expect(kept.exit, kept.output).toBe(0);
      for (let line = 1; line <= 10; line++)
        expect(
          kept.output.split("\n").filter((text) => text === `line ${line}`),
        ).toHaveLength(1);
    }
    expect(planted.exit, planted.output).toBe(75);
  });
});
