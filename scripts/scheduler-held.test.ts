import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Run, Scheduler } from "./scheduler-fixture.ts";
import type { Supervisor } from "./scheduler-held-fixture.ts";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";
import {
  canceled,
  frozen,
  shims,
  strayAfterCut,
} from "./scheduler-held-fixture.ts";

if (process.platform === "linux")
  process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.() ?? 0}`;

const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

process.env.NATIVIUM_AGENT ??= "scheduler-held";

function repository(scheduler: Scheduler): Record<string, unknown> {
  const repo = path.join(scheduler.root, "repo");
  mkdirSync(repo);
  writeFileSync(path.join(repo, "a"), "a");
  const git = (args: Array<string>): string =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, encoding: "utf8" },
    ).trim();
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-qm", "one"]);
  const commit = git(["rev-parse", "HEAD"]);
  git([
    "push",
    "-q",
    path.join(scheduler.root, "w1", "mirror.git"),
    `${commit}:refs/snapshots/${commit}`,
  ]);
  const warm = path.join(scheduler.root, "w1", "checkouts", ".warm");
  mkdirSync(warm, { recursive: true });
  writeFileSync(path.join(warm, "repo"), "");
  return {
    class: "fast",
    checkout: "repo",
    commit,
    tree: git(["show", "-s", "--format=%T", commit]),
    staged: ["w1-host"],
    origin: {
      user: os.userInfo().username,
      host: os.hostname(),
      pid: process.pid,
      agent: process.env.NATIVIUM_AGENT,
    },
  };
}

const SUPERVISORS: Array<Supervisor> = hasSystemd
  ? ["group", "systemd"]
  : ["group"];

type Ending = "limit" | "cancel" | "restart" | "unreadable" | "old record";

const OVERLAP = /^lines [1-9]\d*$|has tree [0-9a-f]+, not the requested/m;

const COUNT = "sleep 1; echo lines $(cat written 2>/dev/null | wc -l)";

async function unlisted(
  plant: string,
  ending: Ending,
  supervisor: Supervisor = "group",
): Promise<{
  first: number | null;
  second: string;
  status: string;
  isFreed: boolean;
  isOver: boolean;
  log: string;
}> {
  const scheduler = await cluster(plant);
  const flag = path.join(scheduler.root, "failing");
  const pid = path.join(scheduler.root, "pid");
  const options = {
    supervisor,
    env: shims(scheduler.root, supervisor, `[ -e ${flag} ] && kill -9 $$`),
  };
  const worker = await scheduler.worker("w1", options);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const shared = repository(scheduler);
  const first = scheduler.submit({
    ...shared,
    limit: ending === "limit" ? 60 : 1200,
    command: [
      "sh",
      "-c",
      `echo $$ > ${pid}; trap "" TERM; while :; do echo first >> written; sleep 0.05; done`,
    ],
  });
  const isFirstAlive = (): boolean => pids(pid).some((id) => isAlive(id));
  try {
    await reached(() => pids(pid).length === 1, 60_000, log);
    writeFileSync(flag, "");
    if (ending !== "limit" && ending !== "cancel") {
      worker.kill("SIGKILL");
      const dir = path.join(scheduler.root, "w1", "jobs", "1-1");
      if (ending !== "restart") {
        const local = path.join(dir, "local.json");
        writeFileSync(local, readFileSync(local, "utf8").slice(0, 20));
      }
      if (ending === "old record") {
        const file = path.join(dir, "launch.json");
        const { memory, checkout, ports, ...old } = JSON.parse(
          readFileSync(file, "utf8"),
        ) as Record<string, unknown>;
        writeFileSync(file, JSON.stringify(old));
      }
      await scheduler.worker("w1", options);
    }
    if (ending !== "limit") await canceled(scheduler);
    const { exit } = await first;
    if (!isFirstAlive()) throw new Error(`job 1 was gone at its end: ${log()}`);
    const next = await scheduler.submit({
      ...shared,
      command: ["sh", "-c", COUNT],
    });
    const status = scheduler.status();
    rmSync(flag);
    const isFreed = await didHappen(
      () => !scheduler.status().includes("problem: held for"),
      20_000,
    );
    return {
      first: exit,
      second: next.log,
      status,
      isFreed,
      isOver: !isFirstAlive(),
      log: log(),
    };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function heldRoom(
  plant: string,
  room: "slot" | "memory" | "gate",
  isRestarted: boolean,
): Promise<{ waited: number | null; output: string; after: number | null }> {
  const scheduler = await cluster(plant);
  const flag = path.join(scheduler.root, "failing");
  const pid = path.join(scheduler.root, "pid");
  const options = {
    slots: room === "memory" ? 3 : 1,
    env: shims(scheduler.root, "group", `[ -e ${flag} ] && kill -9 $$`),
  };
  const worker = await scheduler.worker("w1", options);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const run = scheduler.run([
    "--mem",
    "2500",
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; trap "" TERM; while :; do sleep 0.05; done`,
  ]);
  const waiting = (kind: Array<string>, wait: number): Run =>
    scheduler.run([
      ...kind,
      "--mem",
      "2500",
      "--wait",
      String(wait),
      "--",
      "true",
    ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    writeFileSync(flag, "");
    await canceled(scheduler);
    await within(run.done, 60_000);
    if (isRestarted) {
      worker.kill("SIGKILL");
      await scheduler.worker("w1", options);
    }
    const next = waiting(room === "gate" ? ["--class", "gate"] : [], 120);
    const waited = await within(next.done, 60_000);
    rmSync(flag);
    const after = waiting([], 1200);
    return {
      waited,
      output: `${next.output()}\n${log()}`,
      after: await within(after.done, 60_000),
    };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function doesLauncherEndIt(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant);
  const flag = path.join(scheduler.root, "failing");
  const pid = path.join(scheduler.root, "pid");
  await scheduler.worker("w1", {
    env: shims(scheduler.root, "group", `[ -e ${flag} ] && kill -9 $$`),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; trap "" TERM; while :; do sleep 0.05; done`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    writeFileSync(flag, "");
    await canceled(scheduler);
    await reached(
      () => scheduler.status().includes("problem: held for"),
      60_000,
      run.output,
    );
    return await didHappen(() => pids(pid).every((id) => !isAlive(id)), 25_000);
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function sigterm(
  plant: string,
  supervisor: Supervisor,
): Promise<{ hasIt: boolean; exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.5 });
  const flag = path.join(scheduler.root, "failing");
  const hit = path.join(scheduler.root, "hit");
  const pid = path.join(scheduler.root, "pid");
  const termed = path.join(scheduler.root, "termed");
  const failing =
    supervisor === "group"
      ? `[ -e ${flag} ] && { [ "$2" = lstart= ] && echo >> ${hit}; kill -9 $$; }`
      : `[ "$2" = stop ] && rm ${flag} 2>/dev/null && { echo >> ${hit}; echo "can't answer" >&2; exit 1; }`;
  await scheduler.worker("w1", {
    supervisor,
    env: shims(scheduler.root, supervisor, failing),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; trap "touch ${termed}; exit 0" TERM; while :; do sleep 0.05; done`,
  ]);
  const hits = (): number =>
    existsSync(hit) ? readFileSync(hit, "utf8").length : 0;
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    writeFileSync(flag, "");
    await canceled(scheduler);
    if (supervisor === "group") await delay(4000);
    await reached(() => hits() > 0, 4000, run.output);
    rmSync(flag, { force: true });
    const exit = await within(run.done, 20_000);
    return { hasIt: existsSync(termed), exit, output: run.output() };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function hungStop(
  plant: string,
  isKillHung: boolean,
): Promise<{ exit: number | null; output: string; status: string }> {
  const scheduler = await cluster(plant, { scale: 0.1 });
  const pid = path.join(scheduler.root, "pid");
  const hung = isKillHung
    ? '[ "$2" = stop ] || [ "$2" = kill ]'
    : '[ "$2" = stop ]';
  await scheduler.worker("w1", {
    supervisor: "systemd",
    env: shims(scheduler.root, "systemd", `if ${hung}; then exec sleep 90; fi`),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; while :; do sleep 0.05; done`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    await canceled(scheduler);
    const exit = await within(run.done, 20_000);
    await delay(500);
    return { exit, output: run.output(), status: scheduler.status() };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function throughZoneChange(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const flag = path.join(scheduler.root, "zone");
  const asked = path.join(scheduler.root, "asked");
  await scheduler.worker("w1", {
    env: shims(
      scheduler.root,
      "group",
      `[ -e ${flag} ] && { echo >> ${asked}; export TZ="\${TZ:-Asia/Tokyo}"; }`,
    ),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo started; sleep 8; exit 3",
  ]);
  try {
    await reached(() => run.output().includes("started\n"), 60_000, run.output);
    await delay(1500);
    writeFileSync(flag, "");
    const exit = await within(run, 60_000);
    if (!existsSync(asked)) throw new Error("no ps ran after the zone changed");
    return { exit, output: run.output() };
  } finally {
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function overOldRecord(
  plant: string,
  starts: "in local time" | "not saved",
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const first = await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo started; sleep 10; exit 3",
  ]);
  try {
    await reached(() => run.output().includes("started\n"), 60_000, run.output);
    await delay(1500);
    first.kill("SIGKILL");
    const dir = path.join(scheduler.root, "w1", "jobs", "1-1");
    for (const name of ["local.json", "launch.json"]) {
      const file = path.join(dir, name);
      const { leader, ...rest } = JSON.parse(readFileSync(file, "utf8")) as {
        leader?: string;
      };
      if (leader?.endsWith(" UTC") !== true)
        throw new Error(`${name} names no start time in UTC`);
      const old = leader.slice(0, -" UTC".length);
      writeFileSync(
        file,
        JSON.stringify(
          starts === "not saved" ? rest : { ...rest, leader: old },
        ),
      );
    }
    const family = path.join(dir, "family");
    if (starts === "not saved") rmSync(family);
    else
      writeFileSync(
        family,
        readFileSync(family, "utf8").replaceAll(" UTC", ""),
      );
    await scheduler.worker("w1");
    return { exit: await within(run, 60_000), output: run.output() };
  } finally {
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function oneBadAnswer(
  plant: string,
  supervisor: Supervisor,
  { isFrozen = false, state }: { isFrozen?: boolean; state?: string } = {},
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: isFrozen ? 0.2 : 0.05 });
  const flag = path.join(scheduler.root, "failing");
  const hit = path.join(scheduler.root, "hit");
  const answered = path.join(scheduler.root, "answered");
  const pid = path.join(scheduler.root, "pid");
  const asks =
    supervisor === "group"
      ? '[ "$2" = lstart= ]'
      : '[ "$3" = --property=ActiveState ]';
  const lister = supervisor === "group" ? "/bin/ps" : "/usr/bin/systemctl";
  const failure =
    state == null ? `echo "can't answer" >&2; exit 1` : `echo ${state}; exit 0`;
  const answer = isFrozen
    ? `sleep 1; ${lister} "$@"; status=$?; touch ${answered}; exit $status`
    : failure;
  await scheduler.worker("w1", {
    supervisor,
    env: shims(
      scheduler.root,
      supervisor,
      `${asks} && rm ${flag} 2>/dev/null && { touch ${hit}; ${answer}; }`,
    ),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; sleep 12; exit 3`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    writeFileSync(flag, "");
    await reached(() => existsSync(hit), 11_000, run.output);
    if (isFrozen)
      await frozen(scheduler, answered, supervisor === "group" ? 3000 : 5500);
    return { exit: await within(run.done, 60_000), output: run.output() };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function heldUnreaped(
  plant: string,
): Promise<{ isHeld: boolean; log: string }> {
  const scheduler = await cluster(
    `immune,unheld-group,no-orphan-watch,${plant}`,
  );
  const flag = path.join(scheduler.root, "dead");
  const pid = path.join(scheduler.root, "pid");
  await scheduler.worker("w1", {
    env: shims(
      scheduler.root,
      "group",
      `if [ -e ${flag} ] && [ "$2" = lstart= ]; then /bin/ps "$@" | sed "s/[^ ]* *\$/Z/"; exit 0; fi
if [ -e ${flag} ] && [ "$1 $2" = "-A -o" ]; then /bin/ps "$@" | awk -v dead="$(cat ${flag})" '$3 == dead { sub(/ [A-Z][A-Za-z+<]* +/, " Z ") } { print }'; exit 0; fi`,
    ),
  });
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; trap "" TERM; while :; do sleep 0.05; done`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    const record = path.join(scheduler.root, "w1/jobs/1-1/launch.json");
    const launch = JSON.parse(readFileSync(record, "utf8")) as { pid: number };
    writeFileSync(flag, String(launch.pid));
    await canceled(scheduler);
    await reached(
      () => scheduler.status().includes("job 1 done"),
      60_000,
      () => scheduler.status(),
    );
    const isHeld = await didHappen(
      () => scheduler.status().includes("problem: held for"),
      5000,
    );
    return {
      isHeld,
      log: `${run.output()}\n${readFileSync(path.join(scheduler.root, "w1.log"), "utf8")}`,
    };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

async function unansweredMemory(plant: string): Promise<unknown> {
  const scheduler = await cluster(plant);
  const hit = path.join(scheduler.root, "hit");
  await scheduler.worker("w1", {
    supervisor: "systemd",
    env: shims(
      scheduler.root,
      "systemd",
      `case "$*" in *ControlGroup*) echo >> ${hit}; exit 1 ;; esac`,
    ),
  });
  const run = scheduler.run(["--mem", "500", "--", "sleep", "60"]);
  const ledger = new DatabaseSync(
    path.join(scheduler.root, "state", "ledger.db"),
    { readOnly: true },
  );
  const live = (): unknown =>
    ledger.prepare("SELECT live FROM jobs WHERE id = 1").get()?.live;
  try {
    await reached(
      () => existsSync(hit) && readFileSync(hit, "utf8").length > 2,
      60_000,
      run.output,
    );
    await didHappen(() => live() != null, 6000);
    return live();
  } finally {
    ledger.close();
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

async function isNamedLater(plant: string): Promise<boolean> {
  const scheduler = await cluster(plant, { scale: 1 });
  const flag = path.join(scheduler.root, "failing");
  await scheduler.worker("w1", {
    env: shims(
      scheduler.root,
      "group",
      `[ "$2" = lstart= ] && [ -e ${flag} ] && kill -9 $$`,
    ),
  });
  writeFileSync(flag, "");
  const run = scheduler.run(["--", "sleep", "30"]);
  const record = path.join(scheduler.root, "w1", "jobs", "1-1", "launch.json");
  const leader = (): unknown =>
    (JSON.parse(readFileSync(record, "utf8")) as { leader: unknown }).leader;
  try {
    await reached(() => existsSync(record), 60_000, run.output);
    if (leader() != null) throw new Error("the launcher was named at once");
    rmSync(flag);
    return await didHappen(() => leader() != null, 10_000);
  } finally {
    run.child.kill("SIGKILL");
    await delay(100);
    scheduler.stop();
  }
}

const ENDINGS: Array<[Ending, Supervisor]> = [
  ["limit", "group"],
  ["cancel", "group"],
  ["restart", "group"],
  ["unreadable", "group"],
  ["old record", "group"],
];
if (hasSystemd) ENDINGS.push(["limit", "systemd"], ["unreadable", "systemd"]);

const ROOMS: Array<["slot" | "memory" | "gate", boolean]> = [
  ["slot", false],
  ["slot", true],
  ["memory", false],
  ["memory", true],
  ["gate", false],
];

async function orphanLife(
  plant: string,
  isBack: boolean,
): Promise<number | null> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const worker = await scheduler.worker("w1");
  const pid = path.join(scheduler.root, "pid");
  const supervisor = path.join(scheduler.root, "w1", "worker.pid");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo $$ > ${pid}; while :; do sleep 0.05; done`,
  ]);
  try {
    await reached(() => pids(pid).length === 1, 60_000, run.output);
    worker.kill("SIGKILL");
    rmSync(supervisor);
    const removed = performance.now();
    if (isBack) {
      await delay(4000);
      writeFileSync(supervisor, String(process.pid));
      await delay(1500);
      rmSync(supervisor);
    }
    const isOver = await didHappen(
      () => pids(pid).every((id) => !isAlive(id)),
      25_000,
    );
    return isOver ? performance.now() - removed : null;
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

describe("a job whose worker is gone and left no pid", () => {
  it("is ended by its launcher within the 30 s a worker has to come back, and the control that reads a missing pid as a living worker leaves it running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      orphanLife("", false),
      orphanLife("no-pid-as-alive", false),
    ]);
    expect(kept).not.toBeNull();
    expect(kept).toBeLessThan(15_000);
    expect(planted).toBeNull();
  }, 120_000);

  it("gets those 30 s again once a pid comes back, and the control that counts them once ends it early", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      orphanLife("", true),
      orphanLife("one-restart-grace", true),
    ]);
    expect(kept).not.toBeNull();
    expect(kept).toBeGreaterThan(11_000);
    expect(planted).not.toBeNull();
    expect(planted).toBeLessThan(11_000);
  }, 120_000);
});

describe("a job whose processes nobody can list", () => {
  it.for(ENDINGS)(
    "ends as an infrastructure failure, keeps its checkout until a listing shows it gone, and is killed then, and the control that forgets it hands the checkout to the next job beside it: %s, %s",
    { timeout: 240_000 },
    async ([ending, supervisor], { expect }) => {
      const kept = await unlisted("no-orphan-watch", ending, supervisor);
      const planted = await unlisted(
        "no-orphan-watch,free-held",
        ending,
        supervisor,
      );
      expect(planted.second).toMatch(OVERLAP);
      expect(kept.second).toMatch(/^lines 0$/m);
      expect(kept.first).not.toBe(0);
      expect(kept.status).toMatch(
        /^ {2}problem: held for \d+ (?:s|min): job 1 is over on w1-host, .* \((?:group \d+|nativium-[^)]+)\); its slot/m,
      );
      expect(kept.isFreed, kept.log).toBe(true);
      expect(kept.isOver, kept.log).toBe(true);
    },
  );

  it.for(ROOMS)(
    "keeps its room, so a waiting job ends at its own --wait as an infrastructure failure that names what is held and why, and the control that forgets it starts the job: %s, worker restarted: %s",
    { timeout: 240_000 },
    async ([room, isRestarted], { expect }) => {
      const [kept, planted] = await Promise.all([
        heldRoom("no-orphan-watch", room, isRestarted),
        heldRoom("no-orphan-watch,free-held", room, isRestarted),
      ]);
      expect(kept.waited, kept.output).toBe(75);
      expect(kept.output).toMatch(
        /waited 120 s without starting: .*held: job 1 is over on w1-host, but ps failed for 30 s/,
      );
      expect(kept.output).not.toMatch(/^scheduler: started on w1-host/m);
      expect(kept.after, kept.output).toBe(0);
      expect(planted.output).toMatch(/^scheduler: started on w1-host/m);
    },
  );

  it("is named in the wait of the job behind it, and the control that names only the job leaves out why", async ({
    expect,
  }) => {
    const { output } = await heldRoom(
      "no-orphan-watch,unnamed-hold",
      "slot",
      false,
    );
    expect(output).toContain("waited 120 s without starting");
    expect(output).not.toMatch(/without starting: .*held: job 1 is over/);
  });

  it("is ended by its own launcher while no listing works, and the control that goes on stamping it leaves it running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      doesLauncherEndIt(""),
      doesLauncherEndIt("stamp-held"),
    ]);
    expect(kept).toBe(true);
    expect(planted).toBe(false);
  });

  it.for(SUPERVISORS)(
    "gets its SIGTERM again when the first one failed to go out, and the control that sends it once ends the job without it or not at all: %s",
    async (supervisor, { expect }) => {
      const [kept, planted] = await Promise.all([
        sigterm("", supervisor),
        sigterm("one-sigterm", supervisor),
      ]);
      expect(kept.hasIt, kept.output).toBe(true);
      expect(kept.exit, kept.output).not.toBeNull();
      expect(planted.hasIt, planted.output).toBe(false);
    },
  );

  it.for(SUPERVISORS)(
    "keeps its own exit code after one failed answer, and the control that reads it as gone ends the job: %s",
    async (supervisor, { expect }) => {
      const plant =
        supervisor === "group"
          ? "ps-error-as-gone"
          : "failed-systemctl-as-gone";
      const [kept, planted] = await Promise.all([
        oneBadAnswer("", supervisor),
        oneBadAnswer(plant, supervisor),
      ]);
      expect(kept.exit, kept.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );

  it.runIf(process.platform === "linux").for(SUPERVISORS)(
    "keeps its own exit code when its worker was frozen past the time limit of the question whether it runs, and the control that takes the late answer for a no ends the job: %s",
    { timeout: 120_000 },
    async (supervisor, { expect }) => {
      const plant =
        supervisor === "group"
          ? "late-check-as-gone"
          : "failed-systemctl-as-gone";
      const [kept, planted] = await Promise.all([
        oneBadAnswer("", supervisor, { isFrozen: true }),
        oneBadAnswer(plant, supervisor, { isFrozen: true }),
      ]);
      expect(kept.exit, kept.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );

  it.runIf(hasSystemd)(
    "keeps its own exit code after systemctl exits 0 once with no state or with one the worker doesn't know, and the control that takes both for gone ends the job",
    { timeout: 120_000 },
    async ({ expect }) => {
      const plant = "unlisted-state-as-gone";
      const [empty, unknown, plantedEmpty, plantedUnknown] = await Promise.all([
        oneBadAnswer("", "systemd", { state: "" }),
        oneBadAnswer("", "systemd", { state: "refreshing" }),
        oneBadAnswer(plant, "systemd", { state: "" }),
        oneBadAnswer(plant, "systemd", { state: "refreshing" }),
      ]);
      for (const kept of [empty, unknown])
        expect(kept.exit, kept.output).toBe(3);
      for (const planted of [plantedEmpty, plantedUnknown])
        expect(planted.exit, planted.output).toBe(75);
    },
  );

  it(
    "has every process killed though its worker was frozen during a listing, which cut that answer off, and the control that takes the cut answer for a whole one leaves one running",
    { timeout: 120_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        strayAfterCut("", "processes"),
        strayAfterCut("cut-as-whole", "processes"),
      ]);
      expect(kept.left, kept.output).toEqual([]);
      expect(planted.left, planted.output).toHaveLength(1);
    },
  );

  it(
    "keeps its own exit code when its host's time zone changes while it runs, and the control that reads start times in the host's zone ends it",
    { timeout: 120_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        throughZoneChange(""),
        throughZoneChange("host-zone"),
      ]);
      expect(kept.exit, kept.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );

  it(
    "keeps its own exit code when a new worker finds a record from before start times were saved in UTC, or from before any were saved, and the control that compares a start time in local time ends it",
    { timeout: 120_000 },
    async ({ expect }) => {
      const [unsaved, local, planted] = await Promise.all([
        overOldRecord("", "not saved"),
        overOldRecord("", "in local time"),
        overOldRecord("old-record-as-utc", "in local time"),
      ]);
      expect(unsaved.exit, unsaved.output).toBe(3);
      expect(local.exit, local.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );

  it.runIf(hasSystemd)(
    "is killed after the grace though systemctl stop hangs, is held when systemctl kill hangs too, and the control that trusts the stop waits on",
    async ({ expect }) => {
      const [stop, kill, planted] = await Promise.all([
        hungStop("", false),
        hungStop("", true),
        hungStop("trusted-stop", false),
      ]);
      expect(stop.exit, stop.output).not.toBeNull();
      expect(stop.status).not.toContain("problem: held for");
      expect(kill.exit, kill.output).not.toBeNull();
      expect(kill.status).toMatch(
        /problem: held for .* left its unit \S+ running on w1-host, still there 30 s after SIGKILL/,
      );
      expect(planted.exit, planted.output).toBeNull();
    },
  );

  it.runIf(hasSystemd)(
    "keeps its last memory sample when systemctl doesn't answer, and the control that reads no answer as 0 MB frees memory on paper",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        unansweredMemory(""),
        unansweredMemory("unanswered-as-empty"),
      ]);
      expect(kept).toBeNull();
      expect(planted).toBe(0);
    },
  );

  it("counts as gone when only its zombies are left, and the control that counts them as alive holds its room", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      heldUnreaped(""),
      heldUnreaped("zombie-as-alive"),
    ]);
    expect(kept.isHeld, kept.log).toBe(false);
    expect(planted.isHeld, planted.log).toBe(true);
  });

  it("has its launcher named by a later listing when none answered at its start, and the control leaves it unnamed", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      isNamedLater(""),
      isNamedLater("unnamed-leader"),
    ]);
    expect(kept).toBe(true);
    expect(planted).toBe(false);
  });
});
