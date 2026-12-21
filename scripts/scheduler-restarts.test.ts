import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { cluster, here, reached, TTL } from "./scheduler-fixture.ts";
import { backupLedger } from "./scheduler/install.ts";

function restoredAsIs(state: string): void {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const { restoreLedger } = await import(process.argv[1]); restoreLedger(process.argv[2]);",
      path.join(here, "install.ts"),
      state,
    ],
    { env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: "restore-as-is" } },
  );
}

async function rolledBackFollow(
  plant: string,
): Promise<{ output: string; log: string }> {
  const scheduler = await cluster(plant);
  const state = path.join(scheduler.root, "state");
  const run = scheduler.run([
    "--dim",
    "pool=later",
    "--mem",
    "1500",
    "--",
    "sh",
    "-c",
    "echo start-$((40 + 2)); echo end-$((40 + 2))",
  ]);
  await reached(
    () => run.output().includes("scheduler: waiting"),
    60_000,
    run.output,
  );
  backupLedger(state);
  const small = await scheduler.worker("small", {
    dims: "pool=later",
    memory: 1000,
  });
  await reached(
    () => /waiting \d+ s: .*small-host/.test(run.output()),
    60_000,
    run.output,
  );
  small.kill("SIGKILL");
  await scheduler.restart(300, "SIGKILL", () => restoredAsIs(state));
  await scheduler.worker("w1", { dims: "pool=later" });
  await run.done;
  const headers = {
    authorization: `Bearer ${scheduler.env.NATIVIUM_SCHEDULER_TOKEN}`,
  };
  let log = "";
  for (;;) {
    const response = await fetch(
      `${scheduler.env.NATIVIUM_SCHEDULER_URL}/jobs/1/log?offset=${Buffer.byteLength(log)}`,
      { headers },
    );
    log += await response.text();
    if (response.headers.has("x-exit")) break;
  }
  scheduler.stop();
  return { output: run.output(), log };
}

function doesResumeWhereLogsDiffer({
  output,
  log,
}: {
  output: string;
  log: string;
}): boolean {
  const printed = output
    .split(/(?<=\n)/)
    .filter(
      (line) =>
        !/^scheduler: job \d+ \(|^scheduler: job \d+'s log on the coordinator differs/.test(
          line,
        ),
    )
    .join("");
  let agreed = 0;
  while (agreed < log.length && log[agreed] === printed[agreed]) agreed += 1;
  return printed.endsWith(log.slice(agreed));
}

async function droppedFollow(
  plant: string,
): Promise<{ exit: number; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "i=1; while [ $i -le 30 ]; do echo line $i; i=$((i + 1)); sleep 0.1; done",
  ]);
  await reached(() => run.output().includes("line 5"), 60_000, run.output);
  await scheduler.restart();
  const exit = await run.done;
  scheduler.stop();
  return { exit, output: run.output() };
}

async function survivesCoordinatorDowntime(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; sleep ${TTL / 1000 + 3}; echo finished`,
  ]);
  await reached(() => run.output().includes("started\n"), 60_000, run.output);
  await scheduler.restart(TTL + 1000);
  const exit = await run.done;
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function survivesCoordinatorPause(
  plant: string,
  isStopped = true,
  isBroken = false,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const release = path.join(scheduler.root, "release");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo started; sleep ${TTL / 1000 + 3}; ${isBroken ? `until [ -e ${release} ]; do sleep 0.1; done; ` : ""}echo finished`,
  ]);
  let isDone = false;
  void run.done.then(() => {
    isDone = true;
  });
  await reached(() => run.output().includes("started\n"), 60_000, run.output);
  if (isStopped) await scheduler.pause(TTL + 1000);
  if (isBroken)
    await reached(
      () => isDone || run.output().split("started\n").length > 2,
      60_000,
      run.output,
    );
  writeFileSync(release, "");
  const exit = await run.done;
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

describe("the scheduler", () => {
  it("prints the coordinator's log from where it differs from the printed output after a rollback restored a ledger without log lines its client already printed, and the control that follows past the shorter log never does", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      rolledBackFollow(""),
      rolledBackFollow("follow-ahead"),
    ]);
    expect(kept.output).toContain("start-42\nend-42\n");
    expect(planted.log).toContain("start-42\nend-42\n");
    expect(doesResumeWhereLogsDiffer(kept), kept.output).toBe(true);
    expect(doesResumeWhereLogsDiffer(planted), planted.output).toBe(false);
  });

  it("follows a job's log across a coordinator restart without losing or repeating a line, and the control that reconnects at offset zero repeats lines", async ({
    expect,
  }) => {
    const kept = await droppedFollow("");
    expect(kept.exit, kept.output).toBe(0);
    const lines = kept.output
      .split("\n")
      .filter((line) => line.startsWith("line "));
    expect(lines).toEqual(
      Array.from({ length: 30 }, (_, index) => `line ${index + 1}`),
    );
    const planted = await droppedFollow("follow-offset");
    expect(
      planted.output.split("\n").filter((line) => line === "line 1").length,
    ).toBeGreaterThan(1);
  });

  it("keeps a running job through a coordinator outage longer than a lease, and the control without the grace after a restart expires it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      survivesCoordinatorDowntime(""),
      survivesCoordinatorDowntime("no-grace"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(/^finished$/m);
    expect(kept.output).not.toContain("lease expired");
    expect(planted.exit, planted.output).not.toBe(0);
    expect(planted.output).toMatch(
      /link to the coordinator was lost|lease expired/,
    );
  }, 90_000);

  it("keeps a running job through a coordinator paused past a lease, between ticks or inside one between its stall check and its lease checks, running it once, and the controls that judge leases by the paused clock and that leave the open tick's gap out lapse a lease and break that single run", async ({
    expect,
  }) => {
    const [kept, planted, inTick, inTickJudged] = await Promise.all([
      survivesCoordinatorPause(""),
      survivesCoordinatorPause("no-pause-grace", true, true),
      survivesCoordinatorPause("pause-in-tick", false),
      survivesCoordinatorPause("pause-in-tick,no-tick-gap", false, true),
    ]);
    const lapsed =
      /the worker's lease expired|its client's link to the coordinator was lost/;
    for (const survived of [kept, inTick]) {
      expect(survived.exit, survived.output).toBe(0);
      expect(survived.output.split("started\n")).toHaveLength(2);
      expect(survived.output).toMatch(/^finished$/m);
      expect(survived.output).not.toMatch(lapsed);
    }
    for (const broken of [planted, inTickJudged]) {
      expect(broken.output).toMatch(lapsed);
      expect(
        broken.exit !== 0 || broken.output.split("started\n").length > 2,
        broken.output,
      ).toBe(true);
    }
  }, 90_000);
});
