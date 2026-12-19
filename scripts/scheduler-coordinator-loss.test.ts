import path from "node:path";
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

describe("the scheduler", () => {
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
