import path from "node:path";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  TTL,
  within,
} from "./scheduler-fixture.ts";

async function expiredOnce(
  plant: string,
): Promise<{ exit: number | null; output: string; left: Array<number> }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--dim",
    "pool=test",
    "--",
    "sh",
    "-c",
    `echo $$ >> ${file}; echo started; sleep 1; echo finished`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  first.kill("SIGSTOP");
  await scheduler.worker("w2");
  const exit = await within(run.done, TTL + 5000);
  first.kill("SIGCONT");
  await didHappen(() => pids(file).every((pid) => !isAlive(pid)), 4000);
  const left = pids(file).filter((pid) => isAlive(pid));
  run.child.kill("SIGKILL");
  scheduler.stop();
  killAll(file);
  return { exit, output: run.output(), left };
}

describe("the scheduler", () => {
  it("retries a job once on another worker when its worker's lease expires, and the control that never expires worker leases leaves the client waiting", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      expiredOnce(""),
      expiredOnce("worker-lease"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w1-host, attempt 1: the worker's lease expired \(no heartbeat for 120 s\); retrying once/,
    );
    expect(kept.output).toContain("started on w2-host (attempt 2");
    expect(kept.left).toEqual([]);
    expect(planted.exit, planted.output).toBeNull();
  });

  it("ends a job as an infrastructure failure naming the host and the job when its worker's lease expires on both attempts", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    const first = await scheduler.worker("w1");
    const file = path.join(scheduler.root, "pids");
    const run = scheduler.run([
      "--dim",
      "pool=test",
      "--",
      "sh",
      "-c",
      `echo $$ >> ${file}; echo started; sleep 60`,
    ]);
    await didHappen(() => run.output().includes("started\n"), 10_000);
    first.kill("SIGSTOP");
    const second = await scheduler.worker("w2");
    await didHappen(
      () => run.output().includes("started on w2-host"),
      TTL + 10_000,
    );
    await didHappen(() => pids(file).length === 2, 5000);
    second.kill("SIGSTOP");
    const exit = await within(run.done, TTL + 10_000);
    expect(exit, run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w2-host: the worker's lease expired \(no heartbeat for 120 s\), on both attempts; check that w2-host is up and its worker runs/,
    );
    first.kill("SIGCONT");
    second.kill("SIGCONT");
    expect(
      await didHappen(() => pids(file).every((pid) => !isAlive(pid)), 4000),
      "the fenced workers stop their expired jobs",
    ).toBe(true);
    scheduler.stop();
    killAll(file);
  });
});
