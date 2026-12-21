import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
} from "./scheduler-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

async function orphanLife(
  plant: string,
  isBack: boolean,
): Promise<number | null> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const pid = path.join(scheduler.root, "pid");
  const supervisor = path.join(scheduler.root, "w1", "worker.pid");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; while :; do sleep 0.05; done`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    worker.kill("SIGKILL");
    rmSync(supervisor);
    const removed = performance.now();
    if (isBack) {
      await delay(4000);
      writeFileSync(supervisor, String(process.pid));
      await delay(1500);
      rmSync(supervisor);
    }
    const isOver = await didHappen(
      () => pids(pid).every((id) => !isAlive(id)),
      25_000,
    );
    return isOver ? performance.now() - removed : null;
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

describe("a job whose worker is gone and left no pid", () => {
  it("is ended by its launcher within the 30 s a worker has to come back, and the control that reads a missing pid as a living worker leaves it running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      orphanLife("", false),
      orphanLife("no-pid-as-alive", false),
    ]);
    expect(kept).not.toBeNull();
    expect(kept).toBeLessThan(15_000);
    expect(planted).toBeNull();
  }, 120_000);

  it("gets those 30 s again once a pid comes back, and the control that counts them once ends it early", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      orphanLife("", true),
      orphanLife("one-restart-grace", true),
    ]);
    expect(kept).not.toBeNull();
    expect(kept).toBeGreaterThan(11_000);
    expect(planted).not.toBeNull();
    expect(planted).toBeLessThan(11_000);
  }, 120_000);
});
