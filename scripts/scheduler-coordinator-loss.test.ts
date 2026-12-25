import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { treeOf } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  mayRunOut,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";

function replacedWhole(plant: string): { isReplaced: boolean; text: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scheduler-whole-"));
  const file = path.join(dir, "local.json");
  writeFileSync(file, '{"pid":1}');
  const before = statSync(file).ino;
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { writeWhole } = await import(${JSON.stringify(path.join(import.meta.dirname, "scheduler", "shared.ts"))}); writeWhole(${JSON.stringify(file)}, '{"pid":2}');`,
    ],
    { env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant } },
  );
  const result = {
    isReplaced: statSync(file).ino !== before,
    text: readFileSync(file, "utf8"),
  };
  rmSync(dir, { recursive: true, force: true });
  return result;
}

async function restartedWorker(
  plant: string,
  signal: NodeJS.Signals,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "for i in 1 2 3 4 5 6 7 8 9 10; do echo line $i; sleep 0.2; done",
  ]);
  await reached(() => run.output().includes("line 1\n"), 30_000, run.output);
  worker.kill(signal);
  await delay(500);
  await scheduler.worker("w1");
  const exit = await within(run, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function slowRestart(
  plant: string,
): Promise<{ exit: number | null; output: string; log: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${file}; echo started; sleep 14; echo finished`,
  ]);
  await reached(
    () => run.output().includes("started\n") && pids(file).length === 1,
    10_000,
    run.output,
  );
  const spinners = [1, 2].map(() =>
    spawn("nice", ["-n", "10", "sh", "-c", "while :; do :; done"], {
      stdio: "ignore",
    }),
  );
  worker.kill("SIGKILL");
  writeFileSync(path.join(scheduler.root, "w1", "none"), "sleep 3\n");
  try {
    await scheduler.worker("w1");
    const exit = await within(run, 45_000);
    return {
      exit,
      output: run.output(),
      log: readFileSync(path.join(scheduler.root, "w1.log"), "utf8"),
    };
  } finally {
    for (const spinner of spinners) spinner.kill("SIGKILL");
    run.child.kill("SIGKILL");
    killAll(file);
    scheduler.stop();
  }
}

function markOverlaps(file: string, marks: string): string {
  return `for p in $(cat ${file} 2>/dev/null); do state=$(ps -o stat= -p $p); kill -0 $p 2>/dev/null || continue; case $state in Z*) ;; *) echo "overlap with $p" >> ${marks} ;; esac; done`;
}

async function retryBesideLapsed(
  plant: string,
): Promise<{ exit: number | null; output: string; overlaps: string }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const marks = path.join(scheduler.root, "marks");
  writeFileSync(marks, "");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `${markOverlaps(file, marks)}; echo $$ >> ${file}; echo started; trap '' TERM; sleep 12`,
  ]);
  await reached(
    () => run.output().includes("started\n") && pids(file).length === 1,
    30_000,
    run.output,
  );
  await scheduler.worker("w2");
  first.kill("SIGKILL");
  await reached(
    () => run.output().includes("lease expired"),
    20_000,
    run.output,
  );
  writeFileSync(path.join(scheduler.root, "w1", "none"), "sleep 1\n");
  await scheduler.worker("w1");
  await reached(() => pids(file).length === 2, 30_000, run.output);
  const exit = await within(run, 60_000);
  run.child.kill("SIGKILL");
  killAll(file);
  scheduler.stop();
  return { exit, output: run.output(), overlaps: readFileSync(marks, "utf8") };
}

async function orphanOutlivesFence(
  plant: string,
): Promise<{ overlaps: string; log: string }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const marks = path.join(scheduler.root, "marks");
  writeFileSync(marks, "");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `${markOverlaps(file, marks)}; echo $$ >> ${file}; echo started; trap '' TERM; sleep 60`,
  ]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  await scheduler.worker("w2");
  first.kill("SIGKILL");
  await reached(() => pids(file).length === 2, 60_000, run.output);
  const log = path.join(scheduler.root, "w1", "jobs", "1-1", "log");
  const result = {
    overlaps: readFileSync(marks, "utf8"),
    log: existsSync(log) ? readFileSync(log, "utf8") : "",
  };
  run.child.kill("SIGKILL");
  killAll(file);
  scheduler.stop();
  return result;
}

async function blankStamp(plant: string): Promise<number | null> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo started; sleep 3"]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  const stamp = path.join(scheduler.root, "w1", "jobs", "1-1", "supervised");
  rmSync(stamp);
  mkdirSync(stamp);
  await delay(1000);
  rmSync(stamp, { recursive: true, force: true });
  const exit = await within(run, 20_000);
  scheduler.stop();
  return exit;
}

async function readyToConnected(plant: string): Promise<number> {
  const scheduler = await cluster(plant, { scale: 2 });
  const first = await scheduler.worker("w1");
  first.kill("SIGKILL");
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "w1.log");
  await reached(
    () => readFileSync(file, "utf8").split("worker: connected to").length === 3,
    60_000,
    () => readFileSync(file, "utf8"),
  );
  scheduler.stop();
  const log = readFileSync(file, "utf8");
  const at = (text: string): number => {
    const line = log.split("\n").findLast((entry) => entry.includes(text));
    return Date.parse(line?.split(" ", 1)[0] ?? "");
  };
  return at("worker: connected to") - at("worker: ready after");
}

async function firstLogLine(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const log = path.join(scheduler.root, "w1.log");
  await reached(
    () => readFileSync(log, "utf8").includes("connected"),
    10_000,
    () => readFileSync(log, "utf8"),
  );
  scheduler.stop();
  return readFileSync(log, "utf8").split("\n", 1)[0] ?? "";
}

async function abandonedTreeAlive(
  plant: string,
  digits = Infinity,
): Promise<{ isAlive: boolean; log: string; group: string }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  await reached(() => pids(file).length === 2, 30_000, run.output);
  worker.kill("SIGKILL");
  const local = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
  const text = readFileSync(local, "utf8");
  const pid = text.indexOf('"pid":');
  writeFileSync(
    local,
    text.slice(0, Math.min(text.indexOf(",", pid) + 1, pid + 6 + digits)),
  );
  await scheduler.worker("w1", { connectWithin: 0 });
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  await reached(() => log().includes("worker: abandoned 1-1"), 10_000, log);
  await mayRunOut(
    "abandon-without-kill controls: they kill nothing, so the job's processes stay",
    didHappen(() => pids(file).every((pid) => !isAlive(pid)), 5000),
  );
  const isRunning = pids(file).some((pid) => isAlive(pid));
  run.child.kill("SIGKILL");
  killAll(file);
  scheduler.stop();
  return {
    isAlive: isRunning,
    log: log(),
    group: /"pid":(\d+)/.exec(text)?.[1] ?? "",
  };
}

async function doesTreeOutliveLostCoordinator(plant: string): Promise<boolean> {
  const scale = 0.03;
  const scheduler = await cluster(plant, { scale });
  await scheduler.worker("w1");
  const file = path.join(scheduler.root, "pids");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `sleep 60 & echo $! $$ > ${file}; wait`,
  ]);
  const tree = await treeOf(file, 2, 30_000, run.output);
  scheduler.stopCoordinator();
  const isGone = await tree.isGone((600_000 + 30_000 + 20_000) * scale + 4000);
  scheduler.stop();
  killAll(file);
  return !isGone;
}

async function reopenedOnItsPort(
  plant: string,
): Promise<{
  standby: string;
  exit: number | null;
  output: string;
  log: string;
}> {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-standby-"));
  chmodSync(state, 0o555);
  const scheduler = await cluster(plant, { state: path.join(state, "state") });
  const standby = scheduler.status.bind(scheduler);
  let refused = "";
  try {
    refused = standby();
  } catch (error) {
    refused = String(error);
  }
  chmodSync(state, 0o755);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "coordinator.log"), "utf8");
  await reached(
    () => log().includes("its ledger opened") || log().includes("EADDRINUSE"),
    10_000,
    log,
  );
  try {
    await scheduler.worker("w1");
  } catch {}
  const run = scheduler.run(["--", "echo", "ran"]);
  const exit = await within(run, 10_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { standby: refused, exit, output: run.output(), log: log() };
}

function jobOf(
  root: string,
): { state: string; worker: string | null } | undefined {
  const db = new DatabaseSync(path.join(root, "state", "ledger.db"));
  const row = db.prepare("SELECT state, worker FROM jobs WHERE id = 1").get();
  db.close();
  return row as { state: string; worker: string | null } | undefined;
}

function countPolls(root: string): void {
  const db = new DatabaseSync(path.join(root, "state", "ledger.db"));
  db.exec(
    "CREATE TABLE polls (worker TEXT); CREATE TRIGGER polled AFTER INSERT ON workers BEGIN INSERT INTO polls VALUES (NEW.name); END",
  );
  db.close();
}

function pollsOf(root: string): number {
  const db = new DatabaseSync(path.join(root, "state", "ledger.db"));
  const row = db.prepare("SELECT count(*) AS polls FROM polls").get() as {
    polls: number;
  };
  db.close();
  return row.polls;
}

async function queuedBesideDeadWorker(
  plant: string,
): Promise<{
  job: () => { state: string; worker: string | null } | undefined;
  status: () => string;
  stop: () => void;
}> {
  const scheduler = await cluster(plant, { scale: 10 });
  countPolls(scheduler.root);
  const worker = await scheduler.worker("w1");
  await reached(
    () => pollsOf(scheduler.root) > 1,
    10_000,
    () => scheduler.status(),
  );
  worker.kill("SIGKILL");
  await reached(
    () => worker.exitCode != null || worker.signalCode != null,
    5000,
    () => `worker ${worker.pid} is still running after SIGKILL`,
  );
  const run = scheduler.run(["--wait", "30", "--", "true"]);
  await reached(
    () => jobOf(scheduler.root) != null,
    30_000,
    () => scheduler.status(),
  );
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"));
  const { seen, submitted } = db
    .prepare(
      "SELECT (SELECT seen FROM workers WHERE name = 'w1') AS seen, submitted FROM jobs WHERE id = 1",
    )
    .get() as { seen: number; submitted: number };
  db.close();
  if (submitted >= seen + 100_000)
    throw new Error(
      `poll expired before submission: the job came ${submitted - seen} ms after the dead worker's last poll, past its 100 s heartbeat at scale 10`,
    );
  return {
    job: () => jobOf(scheduler.root),
    status: () => scheduler.status(),
    stop: () => {
      run.child.kill("SIGKILL");
      scheduler.stop();
    },
  };
}

describe("the scheduler", () => {
  it("keeps the socket it answered on while its ledger couldn't open and serves on it once the ledger opens, so no other process can take the port in between, and the control that closes the standby socket first loses the port to a process that grabs it in the gap", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reopenedOnItsPort("grab-port-in-gap"),
      reopenedOnItsPort("grab-port-in-gap,standby-closes"),
    ]);
    expect(kept.standby).toMatch(/can't be written/);
    expect(kept.log).toContain(
      "its ledger opened, so it takes work on the socket it held",
    );
    expect(kept.exit).toBe(0);
    expect(kept.output).toMatch(/^ran$/m);
    expect(planted.log).toContain("EADDRINUSE");
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toMatch(
      /infrastructure failure: submitting to the scheduler coordinator at \S+ failed/,
    );
  }, 60_000);

  it("keeps a job queued when the worker whose long poll is still open was killed, so no job goes to a poll nobody reads and sits as running on a dead worker, as a deploy canary did under load, and the control that dispatches into the closed poll hands it to that worker", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      queuedBesideDeadWorker(""),
      queuedBesideDeadWorker("dispatch-to-closed-poll"),
    ]);
    await reached(() => planted.job()?.worker != null, 30_000, planted.status);
    const [keptJob, plantedJob] = [kept.job(), planted.job()];
    const keptStatus = kept.status();
    kept.stop();
    planted.stop();
    expect(keptJob).toEqual({ state: "queued", worker: null });
    expect(keptStatus).toMatch(/^job 1 queued .*w1-host: about to start/m);
    expect(plantedJob?.worker).toBe("w1");
  }, 90_000);

  it("stops a job once its worker has lost the coordinator for longer than the job's client waits, and the control without that bound leaves it running", async ({
    expect,
  }) => {
    expect(
      await Promise.all([
        doesTreeOutliveLostCoordinator(""),
        doesTreeOutliveLostCoordinator("abandon"),
      ]),
    ).toEqual([false, true]);
  }, 90_000);

  it("heartbeats a running job from a restarted worker before its startup checks, so under load a job outlives a restart whose probes take longer than a worker's lease, runs once, and the worker logs that it adopted it; the control that probes before polling, and the control that skips adoption, each lose the job", async ({
    expect,
  }) => {
    const [kept, probing, skipped] = await Promise.all([
      slowRestart(""),
      slowRestart("probe-before-poll"),
      slowRestart("no-adoption"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).not.toContain("infrastructure failure");
    expect(
      kept.output.split("\n").filter((line) => line === "finished"),
    ).toHaveLength(1);
    expect(kept.log).toMatch(
      /^\S+Z worker: adopted job 1 attempt 1 \(process group \d+, still running/m,
    );
    expect(kept.log).toMatch(/worker: ready after \d+ s of startup checks/);
    expect(probing.output).toContain("infrastructure failure: job 1 ");
    expect(skipped.output).toContain("infrastructure failure: job 1 ");
    expect(skipped.log).not.toContain("adopted job 1");
  }, 120_000);

  it("starts no retry of an attempt whose worker's lease lapsed until that worker confirms the attempt stopped, so a retry on another worker never runs beside the old attempt's processes, and the control that retries at once overlaps them; both arms drop the launcher's worker-pid watch, which would stop the old attempt before the lease lapses, as a restarted worker's fresh pid keeps it from doing", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      retryBesideLapsed("unbound"),
      retryBesideLapsed("unbound,retry-before-fence"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.overlaps).toBe("");
    expect(kept.output).toContain("w1 confirmed attempt 1 stopped");
    expect(planted.overlaps).toMatch(/^overlap with \d+/);
  }, 120_000);

  it("stops a job's own processes once no worker has supervised it for half the fence bound, so with its worker down past the bound the retry starts after the old attempt is gone, and the control without that watch overlaps it; both arms drop the launcher's worker-pid watch, which a crash-looping worker's fresh pid satisfies", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      orphanOutlivesFence("unbound"),
      orphanOutlivesFence("unbound,no-orphan-watch"),
    ]);
    expect(kept.overlaps).toBe("");
    expect(kept.log).toMatch(
      /no worker supervised this job for \d+ s, past half the 30 s/,
    );
    expect(planted.overlaps).toMatch(/^overlap with \d+/);
  }, 120_000);

  it("reads a supervised stamp it can't read, as when it catches the worker mid-write, as its last good one, so the job runs on, and the control that reads it as the epoch stops the job at once", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      blankStamp(""),
      blankStamp("stamp-read-empty"),
    ]);
    expect(kept).toBe(0);
    expect(planted).toBe(75);
  });

  it("takes new jobs as soon as a restarted worker's startup checks end, since it drops the poll it opened before them, and the control that leaves that poll open waits out its heartbeat first", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      readyToConnected(""),
      readyToConnected("held-startup-poll"),
    ]);
    expect(kept).toBeLessThan(5000);
    expect(planted).toBeGreaterThan(8000);
  }, 120_000);

  it("stamps every worker log line with an ISO time, and the control writes them bare", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      firstLogLine(""),
      firstLogLine("unstamped-log"),
    ]);
    expect(kept).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z scheduler worker w1 /,
    );
    expect(planted).toMatch(/^scheduler worker w1 /);
  });

  it("kills the process group of a job whose folder it can't adopt after a restart, taking the group from the whole launch record written beside it, never from a torn local.json, so a pid torn to three digits still names the job's group, logging it as abandoned, and the controls that leave it running or read the torn prefix each show their fault", async ({
    expect,
  }) => {
    const [kept, planted, torn, prefix] = await Promise.all([
      abandonedTreeAlive(""),
      abandonedTreeAlive("abandon-without-kill"),
      abandonedTreeAlive("", 3),
      abandonedTreeAlive("prefix-pid,abandon-without-kill", 3),
    ]);
    for (const whole of [torn, kept]) {
      expect(whole.log).toContain(`(group ${whole.group})`);
      expect(whole.isAlive).toBe(false);
    }
    expect(prefix.log).toContain(
      `none of its processes was found running (group ${prefix.group.slice(0, 3)})`,
    );
    expect(kept.log).toMatch(
      /worker: abandoned 1-1: its local.json can't be read .*; killed its processes \(group \d+\)/,
    );
    expect(planted.isAlive).toBe(true);
    expect(planted.log).toContain("none of its processes was found running");
  });

  it("writes a job's local.json and launch record by renaming a whole new file over the old, so a crash mid-write leaves the last whole record, and the control that writes in place keeps the file and rewrites it", ({
    expect,
  }) => {
    expect(replacedWhole("")).toEqual({ isReplaced: true, text: '{"pid":2}' });
    expect(replacedWhole("torn-local-write")).toEqual({
      isReplaced: false,
      text: '{"pid":2}',
    });
  });

  it("keeps a job running through a worker restart and streams its whole log once, and the control without the restart grace loses it", async ({
    expect,
  }) => {
    const [killed, stopped, planted] = await Promise.all([
      restartedWorker("", "SIGKILL"),
      restartedWorker("", "SIGTERM"),
      restartedWorker("no-restart-grace", "SIGKILL"),
    ]);
    for (const kept of [killed, stopped]) {
      expect(kept.exit, kept.output).toBe(0);
      for (let line = 1; line <= 10; line++)
        expect(
          kept.output.split("\n").filter((text) => text === `line ${line}`),
        ).toHaveLength(1);
    }
    expect(planted.exit, planted.output).toBe(75);
  });
});
