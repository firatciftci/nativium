import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { cluster, CREDENTIAL, didHappen, within } from "./scheduler-fixture.ts";

function lines(file: string): Array<string> {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
}

async function boundedRelease(
  plant: string,
): Promise<{ delay: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.1 });
  await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=4000",
  });
  const started = path.join(scheduler.root, "started");
  for (const label of ["first", "borrower"])
    scheduler.run([
      "--mem",
      "3000",
      "--label",
      label,
      "--",
      "sh",
      "-c",
      `trap "" TERM; echo ${label} >> ${started}; sleep 60`,
    ]);
  if (!(await didHappen(() => lines(started).length === 2, 15_000)))
    throw new Error(
      `the first job and its borrower didn't both start: ${lines(started).join(", ")}`,
    );
  const gateFile = path.join(scheduler.root, "gate-started");
  const submitted = Date.now();
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "4000",
      "--label",
      "fast mac",
      "--",
      "sh",
      "-c",
      `touch ${gateFile}`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  const delay = (await didHappen(() => existsSync(gateFile), 12_000))
    ? Date.now() - submitted
    : null;
  if (delay != null) await within(gate.done, 20_000);
  scheduler.stop();
  return { delay, output: gate.output() };
}

describe("the scheduler", () => {
  it("starts a gate part within the release bound after preempting a borrower that ignores its stop, logging its wait as queue and preemption, and the control without the bound leaves the part waiting", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      boundedRelease("no-hard-stop"),
      boundedRelease("no-hard-stop,unbounded-release"),
    ]);
    expect(kept.delay, kept.output).not.toBeNull();
    expect(kept.delay).toBeLessThan(8000);
    expect(kept.output).toMatch(
      /after \d+ s in the queue and \d+ s for preempted jobs to release their memory/,
    );
    expect(planted.output).toMatch(/^scheduler: job \d+ \(gate fast mac\)$/m);
    expect(planted.delay, planted.output).toBeNull();
  }, 90_000);
});
