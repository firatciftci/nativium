import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { cluster, shimmedPs } from "./scheduler-escaped-fixture.ts";
import { didHappen, mayRunOut, reached, within } from "./scheduler-fixture.ts";

async function failedListing(
  plant: string,
  {
    failing,
    sleep,
  }: { failing: "once" | "launcher" | "environment" | "all"; sleep: number },
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const flag = path.join(scheduler.root, "failing");
  const condition = {
    once: `[ "$2" = lstart= ] && rm ${flag}`,
    launcher: `[ "$2" = lstart= ] && [ -e ${flag} ]`,
    environment: `[ "$2" = -wwE ] && [ -e ${flag} ]`,
    all: `[ -e ${flag} ]`,
  }[failing];
  await scheduler.worker("w1", { env: shimmedPs(scheduler.root, condition) });
  const run = scheduler.run(["--", "sh", "-c", `echo started; sleep ${sleep}`]);
  await reached(() => run.output().includes("started\n"), 20_000, run.output);
  writeFileSync(flag, "");
  const exit = await mayRunOut(
    "unbounded-listing control: nothing ends the job",
    within(run, 30_000),
  );
  if (failing === "once" && existsSync(flag))
    throw new Error("the worker never listed the launcher");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function stuckLauncher(
  plant: string,
): Promise<{ isOver: boolean; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await reached(() => run.output().includes("started\n"), 20_000, run.output);
  const { pid } = JSON.parse(
    readFileSync(
      path.join(scheduler.root, "w1", "jobs", "1-1", "launch.json"),
      "utf8",
    ),
  ) as { pid: number };
  process.kill(pid, "SIGSTOP");
  try {
    run.child.kill("SIGTERM");
    const log = (): string =>
      readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
    const isOver = await didHappen(
      () =>
        log().includes("stay held until ps shows they are gone") &&
        !/^job 1 (?:running|stopping) /m.test(scheduler.status()),
      15_000,
    );
    return { isOver, output: log() };
  } finally {
    process.kill(-pid, "SIGKILL");
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("a Mac job's processes that left its group", () => {
  it("aren't killed because one process listing failed, which reads as unknown rather than gone, and the control that reads it as gone kills the running job", async ({
    expect,
  }) => {
    const options = { failing: "once", sleep: 10 } as const;
    const [kept, planted] = await Promise.all([
      failedListing("", options),
      failedListing("failed-ps-as-gone", options),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(planted.exit, planted.output).toBe(75);
  });

  it("end with it as an infrastructure failure once listing its launcher has failed for 120 s, and the control without that bound leaves the job running", async ({
    expect,
  }) => {
    const options = { failing: "launcher", sleep: 100 } as const;
    const [kept, planted] = await Promise.all([
      failedListing("", options),
      failedListing("unbounded-listing", options),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /infrastructure failure: ps on w1-host couldn't list job 1's launcher for 120 s/,
    );
    expect(planted.exit, planted.output).toBeNull();
  });

  it.for(["all", "environment"] as const)(
    "fail a job that exited 0 as infrastructure when no listing after it can show they are gone, and the control that reads a failed listing as an empty one passes it, failing: %s",
    async (failing, { expect }) => {
      const options = { failing, sleep: 3 };
      const [kept, planted] = await Promise.all([
        failedListing("", options),
        failedListing("empty-listing-as-gone", options),
      ]);
      expect(kept.exit, kept.output).toBe(75);
      expect(kept.output).toContain(
        "ps failed for 30 s, so nothing shows its processes are gone",
      );
      expect(planted.exit, planted.output).toBe(0);
    },
  );

  it("end the wait of a stopped job whose launcher outlives SIGKILL and never writes an exit code, and the control without that bound waits on", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stuckLauncher("immune"),
      stuckLauncher("immune,unbounded-stop"),
    ]);
    expect(kept.isOver, kept.output).toBe(true);
    expect(planted.isOver, planted.output).toBe(false);
  });
});
