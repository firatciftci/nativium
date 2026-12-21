import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import {
  CLIENT_TTL,
  cluster,
  didHappen,
  doesTreeOutliveStoppedClient,
  isAlive,
  killAll,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function doesTreeOutliveKilledClient(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  await reached(() => pids(file).length === 2, 30_000, run.output);
  run.child.kill("SIGKILL");
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    CLIENT_TTL + 3000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function doesTreeOutliveKilledWorker(
  plant: string,
  signal: NodeJS.Signals,
  isSlowPass = false,
): Promise<boolean> {
  const scheduler = await cluster(plant);
  const shims = path.join(scheduler.root, "shims");
  if (isSlowPass) {
    mkdirSync(shims);
    writeFileSync(
      path.join(shims, "cat"),
      '#!/bin/sh\nsleep 0.4\nexec /bin/cat "$@"\n',
    );
    chmodSync(path.join(shims, "cat"), 0o755);
  }
  const worker = await scheduler.worker(
    "w1",
    isSlowPass ? { env: { PATH: `${shims}:${process.env.PATH ?? ""}` } } : {},
  );
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  await reached(() => pids(file).length === 2, 30_000, run.output);
  worker.kill(signal);
  const isGone = await didHappen(
    () => pids(file).every((pid) => !isAlive(pid)),
    8000,
  );
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function lapsedLink(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 60"]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  run.child.kill("SIGSTOP");
  await reached(
    () => scheduler.status().includes("job 1 done"),
    60_000,
    () => scheduler.status(),
  );
  run.child.kill("SIGCONT");
  const exit = await within(run, 60_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

describe("the scheduler", () => {
  it("stops a job and its process tree once its killed client's lease lapses, and the control that never lapses client leases leaves them running", async ({
    expect,
  }) => {
    expect(await doesTreeOutliveKilledClient("")).toBe(false);
    expect(await doesTreeOutliveKilledClient("client-lease")).toBe(true);
  });

  it("stops a job's whole process tree when its client stops, and the control that signals only the job's first process leaves its child", async ({
    expect,
  }) => {
    expect(await doesTreeOutliveStoppedClient("", "group")).toBe(false);
    expect(await doesTreeOutliveStoppedClient("own-group", "group")).toBe(
      false,
    );
    expect(
      await doesTreeOutliveStoppedClient("process-tree,own-group", "group"),
    ).toBe(true);
  });

  it("ends a job whose client lost its link past the client lease as an infrastructure failure naming the link, and the control ends it as if its client had stopped", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      lapsedLink(""),
      lapsedLink("lapse-exit"),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /infrastructure failure: job \d+ .*: its client's link to the coordinator was lost for \d+ s, longer than the 30 s a job waits for its client/,
    );
    expect(planted.exit, planted.output).toBe(143);
  });

  it("stops a job's process tree when its worker is killed or stopped and doesn't come back, and the control whose jobs don't watch their worker leaves them running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveKilledWorker("", "SIGKILL"),
        doesTreeOutliveKilledWorker("", "SIGTERM"),
        doesTreeOutliveKilledWorker("unbound", "SIGTERM"),
      ]),
    ).toEqual([false, false, true]);
  });

  it("stops a job's tree once its worker has been gone for the restart grace by the clock, so a launcher whose every watch pass takes 0.4 s, as on Karger at load 62 where job 2197 left all three trees running, still stops it in time, and the control that counts watch passes leaves it running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveKilledWorker("", "SIGKILL", true),
        doesTreeOutliveKilledWorker("counted-restart-grace", "SIGKILL", true),
      ]),
    ).toEqual([false, true]);
  });
});

async function submitter(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  const run = scheduler.run([
    "--wait",
    "1800",
    "--dim",
    "pool=none",
    "--",
    "true",
  ]);
  await reached(
    () => scheduler.status().includes("pool=none"),
    10_000,
    () => scheduler.status(),
  );
  const status = scheduler.status();
  run.child.kill("SIGKILL");
  scheduler.stop();
  return status;
}

describe("submitters", () => {
  it("records the host, user, and pid of the client that submitted a job, and shows them in status; the planted control drops them", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      submitter(""),
      submitter("no-origin"),
    ]);
    expect(kept).toMatch(
      new RegExp(
        String.raw`submitted by ${os.userInfo().username}@${os.hostname().replaceAll(".", String.raw`\.`)} \(pid \d+\)`,
      ),
    );
    expect(planted).not.toContain("submitted by");
  });
});
