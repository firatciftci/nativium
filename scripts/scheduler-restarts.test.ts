import { describe, it } from "vitest";
import { cluster, didHappen, TTL, within } from "./scheduler-fixture.ts";

async function droppedFollow(
  plant: string,
): Promise<{ exit: number; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "i=1; while [ $i -le 30 ]; do echo line $i; i=$((i + 1)); sleep 0.1; done",
  ]);
  await didHappen(() => run.output().includes("line 5"), 10_000);
  await scheduler.restart();
  const exit = (await within(run.done, 20_000)) ?? -1;
  scheduler.stop();
  return { exit, output: run.output() };
}

async function survivesCoordinatorDowntime(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; sleep ${TTL / 1000 + 3}; echo finished`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  await scheduler.restart(TTL + 1000);
  const exit = await within(run.done, 30_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function survivesCoordinatorPause(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; sleep ${TTL / 1000 + 3}; echo finished`,
  ]);
  await didHappen(() => run.output().includes("started\n"), 10_000);
  await scheduler.pause(TTL + 1000);
  const exit = await within(run.done, 30_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

describe("the scheduler", () => {
  it("follows a job's log across a coordinator restart without losing or repeating a line, and the control that reconnects at offset zero repeats lines", async ({
    expect,
  }) => {
    const kept = await droppedFollow("");
    expect(kept.exit, kept.output).toBe(0);
    const lines = kept.output
      .split("\n")
      .filter((line) => line.startsWith("line "));
    expect(lines).toEqual(
      Array.from({ length: 30 }, (_, index) => `line ${index + 1}`),
    );
    const planted = await droppedFollow("follow-offset");
    expect(
      planted.output.split("\n").filter((line) => line === "line 1").length,
    ).toBeGreaterThan(1);
  });

  it("keeps a running job through a coordinator outage longer than a lease, and the control without the grace after a restart expires it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      survivesCoordinatorDowntime(""),
      survivesCoordinatorDowntime("no-grace"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("finished");
    expect(kept.output).not.toContain("lease expired");
    expect(planted.exit, planted.output).not.toBe(0);
    expect(planted.output).toMatch(
      /link to the coordinator was lost|lease expired/,
    );
  }, 90_000);

  it("keeps a running job through a coordinator paused past a lease, running it once, and the control that judges leases by the paused clock ends it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      survivesCoordinatorPause(""),
      survivesCoordinatorPause("no-pause-grace"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output.split("started\n")).toHaveLength(2);
    expect(kept.output).toContain("finished");
    expect(planted.exit, planted.output).not.toBe(0);
  }, 90_000);
});
