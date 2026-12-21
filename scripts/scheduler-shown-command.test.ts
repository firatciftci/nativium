import { describe, it } from "vitest";
import { cluster, within, withoutCommands } from "./scheduler-fixture.ts";

async function shownWhenNeverPrinted(
  plant: string,
): Promise<{ exit: number | null; output: string; status: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo printed; exit 0; echo unprinted",
  ]);
  const exit = await within(run, 20_000);
  const status = scheduler.status();
  scheduler.stop();
  return { exit, output: run.output(), status };
}

describe("a scheduler test's output", () => {
  it("hides a job's own command in the client's lines and in status, and the control that shows the command lets a check for the job's output pass on a job that never printed it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      shownWhenNeverPrinted(""),
      shownWhenNeverPrinted("shown-command"),
    ]);
    for (const { exit, output, status } of [kept, planted]) {
      expect(exit, output).toBe(0);
      expect(output).toMatch(/^printed$/m);
      expect(status).toMatch(/^job 1 done fast /m);
    }
    expect(kept.output).toContain("(fast <command>)");
    expect(kept.output).not.toContain("unprinted");
    expect(kept.status).not.toContain("unprinted");
    expect(planted.output).toContain("unprinted");
    expect(planted.status).toContain("unprinted");
  });

  it("hides a command wherever the scheduler names a job by it, and leaves the same text alone where a job printed it", ({
    expect,
  }) => {
    const commands = new Set(["echo ran"]);
    for (const [line, hidden] of [
      ["scheduler: job 1 (fast echo ran)", "scheduler: job 1 (fast <command>)"],
      [
        "preempted by gate job 2 (echo ran) on w1-host",
        "preempted by gate job 2 (<command>) on w1-host",
      ],
      [
        "job 3 queued fast echo ran, attempt 0",
        "job 3 queued fast <command>, attempt 0",
      ],
      [
        "job 4 left 512 (echo ran) on w1-host, still there",
        "job 4 left 512 (<command>) on w1-host, still there",
      ],
      ["echo ran", "echo ran"],
      ["+ echo ran", "+ echo ran"],
    ] as const)
      expect(withoutCommands(line, commands)).toBe(hidden);
  });
});
