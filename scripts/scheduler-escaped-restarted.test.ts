import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  abandoned,
  cluster,
  detached,
  rememberedStray,
  shimmedPs,
  TRAPPED,
} from "./scheduler-escaped-fixture.ts";
import {
  didHappen,
  isAlive,
  killAll,
  mayRunOut,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function isNeighborSpared(plant: string): Promise<boolean> {
  const scheduler = await cluster(`immune,${plant}`, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const other = path.join(scheduler.root, "other");
  const job = scheduler.run([
    "--",
    process.execPath,
    "-e",
    detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
  ]);
  await rememberedStray(scheduler.root, file);
  const neighbor = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${other}; exec sleep 90`,
  ]);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    if (!(await didHappen(() => pids(other).length === 1, 30_000)))
      throw new Error(`the other job never started: ${neighbor.output()}`);
    worker.kill("SIGKILL");
    const local = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
    await delay(2000);
    await scheduler.worker("w1");
    if (
      !(await didHappen(() => log().includes("worker: abandoned 1-1"), 30_000))
    )
      throw new Error(`the worker never abandoned the job: ${log()}`);
    await delay(2000);
    return pids(other).every((pid) => isAlive(pid));
  } finally {
    for (const started of [file, other]) killAll(started);
    for (const { child } of [job, neighbor]) child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function hungListing(
  plant: string,
): Promise<{
  hasLostLease: boolean;
  exit: number | null;
  areHeld: boolean;
  areFreed: boolean;
  output: string;
}> {
  const scheduler = await cluster(plant, { scale: 0.3 });
  const devices = "sn-ios=ios:1,sn-android=android:1";
  const worker = await scheduler.worker("w1", { devices });
  const files = ["ios", "android"].map((name) =>
    path.join(scheduler.root, name),
  );
  const flag = path.join(scheduler.root, "hanging");
  const go = path.join(scheduler.root, "go");
  const runs: Array<ReturnType<typeof scheduler.run>> = [];
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  try {
    for (const [index, file] of files.entries()) {
      runs.push(
        scheduler.run([
          "--device",
          `sn-${path.basename(file)}`,
          "--",
          process.execPath,
          "-e",
          detached(TRAPPED, file, { after: "setInterval(() => {}, 1000);" }),
        ]),
      );
      await rememberedStray(scheduler.root, file, `${index + 1}-1`);
    }
    const healthy = scheduler.run([
      "--",
      "sh",
      "-c",
      `echo started; until [ -e ${go} ]; do sleep 0.2; done; echo finished`,
    ]);
    runs.push(healthy);
    if (
      !(await didHappen(() => healthy.output().includes("started\n"), 30_000))
    )
      throw new Error(`the healthy job never started: ${healthy.output()}`);
    worker.kill("SIGKILL");
    for (const key of ["1-1", "2-1"]) {
      const local = path.join(scheduler.root, "w1", "jobs", key, "local.json");
      writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
    }
    writeFileSync(flag, "");
    await scheduler.worker("w1", {
      devices,
      connectWithin: 0,
      env: shimmedPs(
        scheduler.root,
        `while [ -e ${flag} ]; do sleep 0.1; done; false`,
      ),
    });
    const isLapsed = (): boolean =>
      healthy.output().includes("the worker's lease expired");
    const hasRetried = (file: string): boolean => pids(file).length > 1;
    const areAbandoned = (): boolean =>
      ["1-1", "2-1"].every((key) => log().includes(`worker: abandoned ${key}`));
    const settled = reached(() => isLapsed() || areAbandoned(), 70_000, log);
    await (plant === "unbounded-ps"
      ? mayRunOut(
          "unbounded-ps control: its restarted worker hangs in its first listing",
          settled,
        )
      : settled);
    const isConnected = (): boolean =>
      log().split("worker: connected to").length > 2;
    const areHeld =
      !isLapsed() &&
      (await didHappen(isConnected, 20_000)) &&
      !(await didHappen(() => files.some((file) => hasRetried(file)), 5000));
    rmSync(flag);
    writeFileSync(go, "");
    const exit = await mayRunOut(
      "unbounded-ps control: its healthy job lost its lease, so the retry waits out the fence",
      within(healthy, 30_000),
    );
    if (!(await didHappen(isConnected, 40_000)))
      throw new Error(`the restarted worker never connected: ${log()}`);
    const areFreed =
      areHeld &&
      (await didHappen(() => files.every((file) => hasRetried(file)), 40_000));
    return {
      hasLostLease: isLapsed(),
      exit,
      areHeld,
      areFreed,
      output: `${healthy.output()}\n${log()}`,
    };
  } finally {
    rmSync(flag, { force: true });
    for (const file of files) killAll(file);
    for (const { child } of runs) child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("a Mac job's processes that left its group", () => {
  it("lose their launcher once every whole listing has failed for 30 s, while the device stays held, and the control without that bound leaves it running", async ({
    expect,
  }) => {
    const unwatched = "unbound,no-orphan-watch";
    const [kept, planted] = await Promise.all([
      abandoned(unwatched, "whole listings"),
      abandoned(`${unwatched},unbounded-unseen`, "whole listings"),
    ]);
    for (const { isHeld, isFreed, log } of [kept, planted]) {
      expect(isHeld, log).toBe(true);
      expect(isFreed, log).toBe(true);
    }
    expect(kept.hasLauncherEnded, kept.log).toBe(true);
    expect(planted.hasLauncherEnded, planted.log).toBe(false);
  });

  it("don't cost another job its life while a restarted worker waits for them to end, and the control that says it is alive only afterward lets the other job's launcher take it for dead", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      isNeighborSpared(""),
      isNeighborSpared("pid-after-restore"),
    ]);
    expect(kept).toBe(true);
    expect(planted).toBe(false);
  });

  it("don't cost another job its worker's lease while a restarted worker gives up on two jobs and every ps hangs, both devices stay held back, and the control that lets ps hang loses the lease", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      hungListing(""),
      hungListing("unbounded-ps"),
    ]);
    expect(kept.hasLostLease, kept.output).toBe(false);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).not.toContain("attempt 2");
    expect(kept.areHeld, kept.output).toBe(true);
    expect(kept.areFreed, kept.output).toBe(true);
    expect(planted.hasLostLease, planted.output).toBe(true);
  }, 180_000);
});
