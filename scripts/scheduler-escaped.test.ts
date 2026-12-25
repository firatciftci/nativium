import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { cluster } from "./scheduler-escaped-fixture.ts";
import {
  didHappen,
  here,
  marked,
  marker,
  nested,
  within,
} from "./scheduler-fixture.ts";

const HELD_CLUSTER = "holds a private cluster open";

async function clusterPastLimit(
  plant: string,
): Promise<{ left: Array<string>; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = `held-${path.basename(scheduler.root)}`;
  const held = scheduler.run([
    "--limit",
    "1200",
    "--",
    "sh",
    "-c",
    `cd "$1" && NATIVIUM_SCHEDULER_TEST_RUN=${run} NATIVIUM_SCHEDULER_TEST_NESTED=1 NATIVIUM_SCHEDULER_PLANT= exec "$0" node_modules/vitest/vitest.mjs run "$2" -t "$3"`,
    process.execPath,
    path.join(here, "..", ".."),
    import.meta.filename,
    HELD_CLUSTER,
  ]);
  try {
    const hasStarted = await didHappen(
      () =>
        marked(run).some(({ command }) =>
          command.startsWith("sh -c sleep 100"),
        ),
      58_000,
    );
    if (!hasStarted)
      throw new Error(
        `the private cluster never ran its job: ${held.output()}`,
      );
    await within(held, 120_000);
    return {
      left: marked(run).map(({ command }) => command),
      output: held.output(),
    };
  } finally {
    for (const { pid } of marked(run)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    held.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe.skipIf(nested != null)(
  "a Mac job's processes that left its group",
  () => {
    it("are gone when it's stopped at its limit with a private cluster running, before it is reported over, and the control that signals only the job's group leaves the cluster running", async ({
      expect,
    }) => {
      const [kept, planted] = await Promise.all([
        clusterPastLimit(""),
        clusterPastLimit("own-group"),
      ]);
      expect(kept.output).toContain("timed out after 1200 s");
      expect(kept.left).toEqual([]);
      expect(planted.left.length, planted.output).toBeGreaterThan(0);
    }, 240_000);
  },
);

it.runIf(nested != null)(
  HELD_CLUSTER,
  async () => {
    const scheduler = await cluster("unbound,no-orphan-watch");
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      'sleep 100; : "$1"',
      "sh",
      `NATIVIUM_SCHEDULER_TEST_RUN=${marker(scheduler.root)}`,
    ]);
    await within(run, 110_000);
    scheduler.stop();
  },
  150_000,
);
