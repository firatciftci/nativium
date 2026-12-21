import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
  STOP_GRACE,
} from "./scheduler-fixture.ts";

const ANSWERS = {
  failing: "exit 3",
  silent: "exit 1",
  hanging: "exec sleep 60",
};

async function leftBehind(
  plant: string,
  answer: keyof typeof ANSWERS,
  isStopped: boolean,
): Promise<{ isChildAlive: boolean; log: string }> {
  const scheduler = await cluster(plant);
  const shims = path.join(scheduler.root, "shims");
  mkdirSync(shims);
  writeFileSync(path.join(shims, "pgrep"), `#!/bin/sh\n${ANSWERS[answer]}\n`, {
    mode: 0o755,
  });
  await scheduler.worker("w1", {
    env: { PATH: `${shims}:${process.env.PATH ?? ""}` },
  });
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    String.raw`sh -c "trap '' TERM; echo \$\$ > ${file}; exec sleep 60" & ${isStopped ? "wait" : `until [ -s ${file} ]; do sleep 0.05; done`}`,
  ]);
  try {
    await reached(() => pids(file).length === 1, 30_000, run.output);
    if (isStopped) run.child.kill("SIGTERM");
    const isGone = await didHappen(
      () => pids(file).every((pid) => !isAlive(pid)),
      STOP_GRACE + 15_000,
    );
    return { isChildAlive: !isGone, log: run.output() };
  } finally {
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("a job's launcher", () => {
  for (const answer of ["failing", "silent"] as const)
    for (const isStopped of [true, false])
      it(`ends what its job left in its group when pgrep is ${answer} and the job ${isStopped ? "was stopped" : "ended by itself"}, also when the worker finds nothing, and the control that reads no answer as an empty group leaves it running`, async ({
        expect,
      }) => {
        const [kept, planted] = await Promise.all([
          leftBehind("own-group", answer, isStopped),
          leftBehind("own-group,no-answer-as-alone", answer, isStopped),
        ]);
        expect(kept.isChildAlive, kept.log).toBe(false);
        expect(planted.isChildAlive, planted.log).toBe(true);
      }, 120_000);

  it("ends that group within its bound when pgrep hangs, also when no worker ends it, and the control that waits for pgrep leaves it running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      leftBehind("own-group,immune", "hanging", true),
      leftBehind("own-group,immune,unbounded-pgrep", "hanging", true),
    ]);
    expect(kept.isChildAlive, kept.log).toBe(false);
    expect(planted.isChildAlive, planted.log).toBe(true);
  }, 120_000);
});
