import { describe, it } from "vitest";
import {
  cluster,
  committedRepo,
  didHappen,
  within,
} from "./scheduler-fixture.ts";

async function boundedWait(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000 });
  const holder = scheduler.run([
    "--mem",
    "800",
    "--label",
    "holder",
    "--",
    "sh",
    "-c",
    "echo started; sleep 30",
  ]);
  await didHappen(() => holder.output().includes("started\n"), 10_000);
  const waiter = scheduler.run(["--mem", "500", "--wait", "60", "--", "true"]);
  const exit = await within(waiter.done, 6000);
  waiter.child.kill("SIGKILL");
  holder.child.kill("SIGTERM");
  await holder.done;
  scheduler.stop();
  return { exit, output: waiter.output() };
}

async function limited(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--limit", "20", "--", "sleep", "30"]);
  const exit = await within(run.done, 5000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function coldRuns(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const outputs: Array<string> = [];
  for (let round = 0; round < 2; round++) {
    const run = scheduler.run(
      ["--here", "--limit", "20", "--", "sh", "-c", "sleep 2; echo built"],
      { CWD: repo },
    );
    const exit = await within(run.done, 30_000);
    outputs.push(
      `${exit} ${run.output().includes("built\n") ? "built" : "stopped"}`,
    );
  }
  scheduler.stop();
  return outputs;
}

describe("the scheduler", () => {
  it("ends a wait past its bound as an infrastructure failure that names what holds the host, and the control without the bound waits on", async ({
    expect,
  }) => {
    const kept = await boundedWait("");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /waited 60 s without starting: w1-host: 500 MB doesn't fit beside 800 of 1000 MB held by job \d+ \(fast holder, running/,
    );
    expect(kept.output).toMatch(
      /scheduler: waiting \d+ s: w1-host: 500 MB doesn't fit/,
    );
    const planted = await boundedWait("wait-bound");
    expect(planted.exit, planted.output).toBeNull();
  });

  it("stops a job past its class's run limit and reports it as timed out, and the control without the limit lets it run on", async ({
    expect,
  }) => {
    const kept = await limited("");
    expect(kept.exit, kept.output).toBe(124);
    expect(kept.output).toContain("timed out after 20 s");
    const planted = await limited("run-limit");
    expect(planted.exit, planted.output).toBeNull();
  });

  it("gives a run in a checkout with no build stamp a cold run limit once, then the class's limit, and the control without the cold limit stops the cold run", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      coldRuns(""),
      coldRuns("no-cold-limit"),
    ]);
    expect(kept).toEqual(["0 built", "124 stopped"]);
    expect(planted[0]).toBe("124 stopped");
  });
});
