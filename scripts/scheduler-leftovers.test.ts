import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { treeOf } from "./scheduler-arms-fixture.ts";
import {
  children,
  cluster,
  CLUSTERS,
  clusterSlot,
  described,
  didHappen,
  here,
  killAll,
  made,
  marked,
  marker,
  mayRunOut,
  nested,
  reached,
  STOPPED_SUITE,
  within,
} from "./scheduler-fixture.ts";

async function budgetFreedEarly(plant: string): Promise<string> {
  const scheduler = await cluster(plant, { scale: 0.25 });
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
  await treeOf(file, 2, 30_000, holder.output);
  holder.child.kill("SIGKILL");
  const waiter = scheduler.run([
    "--mem",
    "500",
    "--",
    "sh",
    "-c",
    `for pid in $(cat ${file}); do case $(ps -o stat= -p $pid) in ""|Z*) ;; *) echo "alive $pid" ;; esac; done; echo checked`,
  ]);
  await within(waiter, 60_000);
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
    () =>
      marked(run).some(({ command }) => command.startsWith("sh -c sleep 60")),
    60_000,
  );
  const stopped = performance.now();
  suite.kill("SIGTERM");
  await reached(
    () => suite.exitCode != null || suite.signalCode != null,
    20_000,
    () => readFileSync(path.join(root, "vitest.log"), "utf8"),
  );
  await mayRunOut(
    "the control without process groups leaves its processes",
    didHappen(() => marked(run).length === 0, 8000),
  );
  const left = marked(run);
  const listed = described(left);
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (!hasJob)
    throw new Error(
      `the stopped suite never ran its job: ${readFileSync(path.join(root, "vitest.log"), "utf8").slice(-2000)}`,
    );
  return left.length === 0
    ? []
    : [
        `pid, group, parent, state, start, and command ${Math.round(performance.now() - stopped)} ms after the stop, with load ${(os.loadavg()[0] ?? 0).toFixed(1)}; the suite ended with ${suite.exitCode ?? suite.signalCode ?? "nothing yet"}:`,
        ...listed,
      ];
}

describe("the scheduler", () => {
  it("holds a killed client's budget until every process of its job is gone, and the control that frees it when the first process ends, with a launcher that dies with the SIGTERM, lets a job start beside a live one", async ({
    expect,
  }) => {
    const [kept, held, planted] = await Promise.all([
      budgetFreedEarly(""),
      budgetFreedEarly("own-group"),
      budgetFreedEarly("unheld-group,own-group"),
    ]);
    for (const whole of [kept, held]) {
      expect(whole, whole).toMatch(/^checked$/m);
      expect(whole, whole).not.toMatch(/^alive \d+$/m);
    }
    expect(planted, planted).toMatch(/^alive \d+$/m);
  });

  it.skipIf(nested != null)(
    "leaves no process of its run behind when the suite is stopped with SIGTERM mid-run, and the control without process groups leaves its coordinator, worker, and job",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        leftAfterStop(""),
        leftAfterStop("unguarded"),
      ]);
      expect(kept, kept.join("\n")).toEqual([]);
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
    await within(run, 25_000);
    scheduler.stop();
  });

  it("starts a test's worker again only once that start connects, so one that never connects fails its test by name, though the log still holds the first start's line", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    const log = path.join(scheduler.root, "w1.log");
    const connected = (): number =>
      readFileSync(log, "utf8").split("worker: connected to").length - 1;
    const first = await scheduler.worker("w1");
    first.kill("SIGKILL");
    const second = await scheduler.worker("w1");
    expect(connected()).toBe(2);
    second.kill("SIGKILL");
    await expect(
      scheduler.worker("w1", {
        connectWithin: 3000,
        env: { NATIVIUM_SCHEDULER_URL: "http://127.0.0.1:9" },
      }),
    ).rejects.toThrow(/^worker w1 didn't connect: /);
    expect(connected()).toBe(2);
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
