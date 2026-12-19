import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  children,
  CLIENT_TTL,
  cluster,
  CLUSTERS,
  clusterSlot,
  didHappen,
  here,
  killAll,
  made,
  marked,
  marker,
  nested,
  pids,
  SCALE,
  STOP_GRACE,
  STOPPED_SUITE,
  within,
} from "./scheduler-fixture.ts";

async function budgetFreedEarly(plant: string): Promise<string> {
  const scale = 0.25;
  const scheduler = await cluster(plant, { scale });
  await scheduler.worker("w1", { memory: 1000 });
  const file = path.join(scheduler.root, "pids");
  const holder = scheduler.run([
    "--mem",
    "800",
    "--",
    "sh",
    "-c",
    `sh -c 'trap "" TERM; echo $$ >> ${file}; while :; do sleep 0.1; done' & echo $$ >> ${file}; wait`,
  ]);
  await didHappen(() => pids(file).length === 2, 10_000);
  holder.child.kill("SIGKILL");
  const waiter = scheduler.run([
    "--mem",
    "500",
    "--",
    "sh",
    "-c",
    `for pid in $(cat ${file}); do kill -0 $pid 2>/dev/null && echo "alive $pid"; done; echo checked`,
  ]);
  await within(waiter.done, ((CLIENT_TTL + STOP_GRACE) / SCALE) * scale + 6000);
  scheduler.stop();
  killAll(file);
  return waiter.output();
}

async function leftAfterStop(plant: string): Promise<Array<string>> {
  const run = `stopped-${process.pid}-${plant || "kept"}-${Date.now()}`;
  const root = mkdtempSync(path.join(os.tmpdir(), "scheduler-stopped-"));
  made.push(root);
  const fd = openSync(path.join(root, "vitest.log"), "a");
  const suite = spawn(
    process.execPath,
    [
      path.join(here, "..", "..", "node_modules", "vitest", "vitest.mjs"),
      "run",
      import.meta.filename,
      "-t",
      STOPPED_SUITE,
    ],
    {
      cwd: path.join(here, "..", ".."),
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: run,
        NATIVIUM_SCHEDULER_TEST_NESTED: "1",
        NATIVIUM_SCHEDULER_PLANT: plant,
        TMPDIR: root,
      },
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  children.push(suite);
  const hasJob = await didHappen(
    () => marked(run).some(({ command }) => command.includes("sleep 60")),
    60_000,
  );
  suite.kill("SIGTERM");
  await didHappen(
    () => suite.exitCode != null || suite.signalCode != null,
    20_000,
  );
  await didHappen(() => marked(run).length === 0, 8000);
  const left = marked(run);
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (!hasJob)
    throw new Error(
      `the stopped suite never ran its job: ${readFileSync(path.join(root, "vitest.log"), "utf8").slice(-2000)}`,
    );
  return left.map(({ command }) => command);
}

describe("the scheduler", () => {
  it("holds a killed client's budget until every process of its job is gone, and the control that frees it when the first process ends lets a job start beside a live one", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      budgetFreedEarly(""),
      budgetFreedEarly("early-release"),
    ]);
    expect(kept).toContain("checked");
    expect(kept).not.toMatch(/^alive \d+$/m);
    expect(planted).toMatch(/^alive \d+$/m);
  });

  it.skipIf(nested != null)(
    "leaves no process of its run behind when the suite is stopped with SIGTERM mid-run, and the control without process groups leaves its coordinator, worker, and job",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        leftAfterStop(""),
        leftAfterStop("unguarded"),
      ]);
      expect(kept).toEqual([]);
      expect(planted.length, planted.join("\n")).toBeGreaterThan(0);
    },
    120_000,
  );

  it.runIf(nested != null)(STOPPED_SUITE, async () => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const run = scheduler.run([
      "--",
      "sh",
      "-c",
      'sleep 60; : "$1"',
      "sh",
      `NATIVIUM_SCHEDULER_TEST_RUN=${marker(scheduler.root)}`,
    ]);
    await within(run.done, 25_000);
    scheduler.stop();
  });

  it("runs at most CLUSTERS test clusters at once in a test file, starting a waiting one when another stops", async ({
    expect,
  }) => {
    const releases = await Promise.all(
      Array.from({ length: CLUSTERS }, async () => clusterSlot()),
    );
    const state = { isStarted: false };
    const next = (async () => {
      const release = await clusterSlot();
      state.isStarted = true;
      return release;
    })();
    await delay(200);
    expect(state.isStarted).toBe(false);
    releases[0]?.();
    (await next)();
    expect(state.isStarted).toBe(true);
    for (const release of releases) release();
  });
});
