import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { treeOf } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  didHappen,
  isAlive,
  killAll,
  mayRunOut,
  pids,
  reached,
  TTL,
  within,
} from "./scheduler-fixture.ts";

const FENCE = 5 * TTL;
const HELD = /^job 2 queued .*device sn-android is leased by job 1 /m;

async function retryGap(
  { output }: { output: () => string },
  attempt: number,
): Promise<number | null> {
  if (
    !(await didHappen(() => output().includes("retrying once"), TTL + 10_000))
  )
    return null;
  const lapsed = Date.now();
  const hasStarted = await didHappen(
    () => output().includes(`(attempt ${attempt}, `),
    FENCE + 10_000,
  );
  return hasStarted ? Date.now() - lapsed : null;
}

async function expiredOnce(
  plant: string,
): Promise<{
  exit: number | null;
  gap: number | null;
  output: string;
  starts: number;
  left: Array<number>;
}> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--dim",
    "pool=test",
    "--",
    "sh",
    "-c",
    `echo $$ >> ${file}; echo started; sleep 1; echo finished`,
  ]);
  const tree = await treeOf(file, 1, 30_000, run.output);
  await reached(() => run.output().includes("started\n"), 30_000, run.output);
  first.kill("SIGSTOP");
  await scheduler.worker("w2");
  const gap = await retryGap(run, 2);
  if (gap != null)
    await reached(() => pids(file).length === 2, 10_000, run.output);
  const exit = await mayRunOut(
    "worker-lease control: the lease never expires, so the job is never retried",
    within(run, 10_000),
  );
  first.kill("SIGCONT");
  await reached(
    () => tree.left().length === 0,
    4000,
    () => `still running: ${tree.left().join(", ")}`,
  );
  const left = tree.left();
  const starts = pids(file).length;
  run.child.kill("SIGKILL");
  scheduler.stop();
  killAll(file);
  return { exit, gap, output: run.output(), starts, left };
}

async function threeWaits(
  plant: string,
): Promise<{
  exit: number | null;
  gap: number | null;
  output: string;
  starts: number;
}> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1", {
    memory: 8000,
    slots: 4,
    parts: "fast mac=2000,hosts=4000",
    optional: "hosts",
  });
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--class",
    "background",
    "--mem",
    "5000",
    "--",
    "sh",
    "-c",
    `echo $$ >> ${file}; sleep 90`,
  ]);
  await reached(() => pids(file).length === 1, 15_000, run.output);
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "4000",
      "--label",
      "compile-hosts ios",
      "--",
      "sleep",
      "1",
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(gate, 20_000);
  await reached(
    () => pids(file).length === 2,
    15_000,
    () => scheduler.status(),
  );
  first.kill("SIGSTOP");
  const second = await scheduler.worker("w2", { memory: 8000 });
  const gap = await retryGap(run, 3);
  await reached(
    () => pids(file).length === 3,
    10_000,
    () => scheduler.status(),
  );
  second.kill("SIGSTOP");
  const third = await scheduler.worker("w3", { memory: 8000 });
  await reached(
    () => run.child.exitCode != null || pids(file).length === 4,
    TTL + FENCE + 10_000,
    () => scheduler.status(),
  );
  const exit = run.child.exitCode;
  const starts = pids(file).length;
  for (const worker of [first, second, third]) worker.kill("SIGCONT");
  run.child.kill("SIGKILL");
  scheduler.stop();
  killAll(file);
  return { exit, gap, output: run.output(), starts };
}

async function besideFenced(
  plant: string,
  isPrinting: boolean,
  isCoordinatorNew = false,
): Promise<{
  hasLapsed: boolean;
  otherExit: number | null;
  hasOtherRun: boolean;
  isOldAlive: boolean;
  hasShared: boolean;
  hasFollowed: boolean;
  status: string;
}> {
  const scheduler = await cluster(`no-hard-stop${plant}`);
  const worker = await scheduler.worker("w1", {
    devices: "sn-android=android:1",
    slots: 4,
  });
  const file = path.join(scheduler.root, "pids");
  const second = path.join(scheduler.root, "second");
  const run = scheduler.run([
    "--device",
    "sn-android",
    "--",
    "sh",
    "-c",
    `[ -e ${file} ] && exit 0; trap '' TERM; echo $$ > ${file}; echo started; while :; do ${isPrinting ? "echo tick; " : ""}sleep 0.1; done`,
  ]);
  try {
    await reached(
      () => run.output().includes("started\n") && pids(file).length === 1,
      20_000,
      run.output,
    );
    scheduler.run(["--device", "sn-android", "--", "touch", second]);
    await reached(
      () => scheduler.status().includes("job 2"),
      10_000,
      () => scheduler.status(),
    );
    worker.kill("SIGSTOP");
    const hasLapsed = await didHappen(
      () => run.output().includes("lease expired"),
      TTL + 10_000,
    );
    if (isCoordinatorNew) await scheduler.restart();
    worker.kill("SIGCONT");
    const other = scheduler.run(["--", "echo", "ran"]);
    const otherExit = await mayRunOut(
      "held-stops-host control: its host starts nothing, so the other job waits",
      within(other, 5000),
    );
    const hasOtherRun = /^ran$/m.test(other.output());
    await mayRunOut(
      "kept arms and held-stops-host control: the second job must not start while the old attempt holds the device",
      didHappen(() => existsSync(second), 3000),
    );
    const status = scheduler.status();
    const isOldAlive = pids(file).some((pid) => isAlive(pid));
    const hasShared = existsSync(second);
    killAll(file);
    const hasFollowed = await didHappen(() => existsSync(second), 20_000);
    return {
      hasLapsed,
      otherExit,
      hasOtherRun,
      isOldAlive,
      hasShared,
      hasFollowed,
      status,
    };
  } finally {
    worker.kill("SIGCONT");
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function restartedWithoutAttempt(
  plant: string,
): Promise<{
  hasLapsed: boolean;
  wasHeld: boolean;
  isOldAlive: boolean;
  hasStarted: boolean;
}> {
  const scheduler = await cluster(`no-hard-stop${plant}`);
  const devices = "sn-android=android:1";
  const worker = await scheduler.worker("w1", { devices });
  const file = path.join(scheduler.root, "pids");
  const second = path.join(scheduler.root, "second");
  const run = scheduler.run([
    "--device",
    "sn-android",
    "--",
    "sh",
    "-c",
    `[ -e ${file} ] && exit 0; trap '' TERM; echo $$ > ${file}; echo started; while :; do echo tick; sleep 0.1; done`,
  ]);
  try {
    await reached(
      () => run.output().includes("started\n") && pids(file).length === 1,
      20_000,
      run.output,
    );
    scheduler.run(["--device", "sn-android", "--", "touch", second]);
    await reached(
      () => scheduler.status().includes("job 2"),
      10_000,
      () => scheduler.status(),
    );
    worker.kill("SIGSTOP");
    const hasLapsed = await didHappen(
      () => run.output().includes("lease expired"),
      TTL + 10_000,
    );
    worker.kill("SIGCONT");
    const isHeld = await didHappen(() => HELD.test(scheduler.status()), 5000);
    const wasHeld = isHeld && !existsSync(second);
    worker.kill("SIGKILL");
    await scheduler.worker("w1", {
      devices,
      env: { NATIVIUM_SCHEDULER_PLANT: `no-hard-stop,no-adoption${plant}` },
    });
    const hasStarted = await didHappen(() => existsSync(second), 8000);
    return {
      hasLapsed,
      wasHeld,
      isOldAlive: pids(file).some((pid) => isAlive(pid)),
      hasStarted,
    };
  } finally {
    worker.kill("SIGCONT");
    killAll(file);
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("the scheduler", () => {
  it("retries a job once on another worker when its worker's lease expires, no sooner than the fence that a silent worker's attempt holds and soon after it ends, and the controls that never expire worker leases and that ignore the fence leave the client waiting and start the retry at once", async ({
    expect,
  }) => {
    const [kept, planted, unfenced] = await Promise.all([
      expiredOnce(""),
      expiredOnce("worker-lease"),
      expiredOnce("retry-before-fence"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w1-host, attempt 1: the worker's lease expired \(no heartbeat for 120 s\); retrying once/,
    );
    expect(kept.output).toContain("started on w2-host (attempt 2");
    expect(kept.gap, kept.output).toBeGreaterThan(FENCE - 5000);
    expect(kept.gap).toBeLessThan(FENCE + 10_000);
    expect(kept.starts, kept.output).toBe(2);
    expect(kept.left).toEqual([]);
    expect(planted.output).toMatch(/^started$/m);
    expect(planted.starts, planted.output).toBe(1);
    expect(planted.exit, planted.output).toBeNull();
    expect(unfenced.starts, unfenced.output).toBe(2);
    expect(unfenced.gap, unfenced.output).toBeLessThan(FENCE - 5000);
  });

  it("ends a job as an infrastructure failure naming the host and the job when its worker's lease expires on both attempts", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    const first = await scheduler.worker("w1");
    const file = path.join(scheduler.root, "pids");
    const run = scheduler.run([
      "--dim",
      "pool=test",
      "--",
      "sh",
      "-c",
      `echo $$ >> ${file}; echo started; sleep 60`,
    ]);
    await treeOf(file, 1, 30_000, run.output);
    await reached(() => run.output().includes("started\n"), 30_000, run.output);
    first.kill("SIGSTOP");
    const second = await scheduler.worker("w2");
    const gap = await retryGap(run, 2);
    expect(gap, run.output()).toBeGreaterThan(FENCE - 5000);
    expect(gap).toBeLessThan(FENCE + 10_000);
    expect(run.output()).toContain("started on w2-host (attempt 2");
    const tree = await treeOf(file, 2, 20_000, run.output);
    second.kill("SIGSTOP");
    const exit = await within(run, TTL + 10_000);
    expect(exit, run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: job \d+ \(fast .*\) on w2-host: the worker's lease expired \(no heartbeat for 120 s\), on both attempts; check that w2-host is up and its worker runs/,
    );
    first.kill("SIGCONT");
    second.kill("SIGCONT");
    expect(
      await tree.isGone(4000),
      "the fenced workers stop their expired jobs",
    ).toBe(true);
    scheduler.stop();
    killAll(file);
  });

  it("holds the device of an attempt whose worker lost its lease and came back until that attempt has ended, whether it prints or not, while a job that needs none of it runs beside it, and the control that forgets the attempt gives the device to the next job beside it", async ({
    expect,
  }) => {
    const [printing, silent, planted] = await Promise.all([
      besideFenced("", true),
      besideFenced("", false),
      besideFenced(",unheld-attempt", true),
    ]);
    for (const { status, ...held } of [printing, silent]) {
      expect(held, status).toEqual({
        hasLapsed: true,
        otherExit: 0,
        hasOtherRun: true,
        isOldAlive: true,
        hasShared: false,
        hasFollowed: true,
      });
      expect(status).toMatch(HELD);
    }
    expect(planted.hasLapsed).toBe(true);
    expect(planted.isOldAlive).toBe(true);
    expect(planted.hasShared).toBe(true);
  }, 120_000);

  it("holds an old attempt's device from its worker's first poll, so a coordinator that restarted while the worker was away, and knows nothing of the attempt, never gives the device away, and the control that takes no report from a first poll does", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      besideFenced("", true, true),
      besideFenced(",late-report", true, true),
    ]);
    const { status, ...held } = kept;
    expect(held, status).toEqual({
      hasLapsed: true,
      otherExit: 0,
      hasOtherRun: true,
      isOldAlive: true,
      hasShared: false,
      hasFollowed: true,
    });
    expect(status).toMatch(HELD);
    expect(planted.hasLapsed).toBe(true);
    expect(planted.isOldAlive).toBe(true);
    expect(planted.hasShared).toBe(true);
  }, 120_000);

  it("keeps a host working while an attempt it can't stop lives on, and the control that stops the host's dispatch for it leaves an unrelated job waiting", async ({
    expect,
  }) => {
    const planted = await besideFenced(",held-stops-host", true);
    expect(planted.hasLapsed).toBe(true);
    expect(planted.isOldAlive).toBe(true);
    expect(planted.status).toMatch(HELD);
    expect(planted.otherExit).toBeNull();
    expect(planted.hasOtherRun).toBe(false);
  }, 120_000);

  it("frees an old attempt's device once its worker restarts and no longer reports the attempt, and the control that keeps what a worker once reported holds the device from the next job", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      restartedWithoutAttempt(""),
      restartedWithoutAttempt(",held-outlives-report"),
    ]);
    expect(kept).toEqual({
      hasLapsed: true,
      wasHeld: true,
      isOldAlive: true,
      hasStarted: true,
    });
    expect(planted).toEqual({
      hasLapsed: true,
      wasHeld: true,
      isOldAlive: true,
      hasStarted: false,
    });
  }, 120_000);

  it("gives a job at most three waits, one from submission, one after a preemption, and one after its worker is lost, so a second loss ends it as an infrastructure failure, and the control that retries twice starts it a fourth time", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      threeWaits(""),
      threeWaits("retry-twice"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain("preempted by gate job");
    expect(kept.output).toMatch(/attempt 2: .*; retrying once/);
    expect(kept.output).toContain("on both attempts");
    expect(kept.starts).toBe(3);
    expect(kept.gap).toBeGreaterThan(FENCE - 5000);
    expect(kept.gap).toBeLessThan(FENCE + 10_000);
    expect(planted.exit, planted.output).toBeNull();
    expect(planted.starts).toBe(4);
  }, 240_000);
});
