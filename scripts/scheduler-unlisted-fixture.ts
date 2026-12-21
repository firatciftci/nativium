import { execFileSync } from "node:child_process";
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
import { it } from "vitest";
import type { Scheduler } from "./scheduler-fixture.ts";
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
import { canceled, frozen, shims } from "./scheduler-held-fixture.ts";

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

export type Ending =
  | "limit"
  | "cancel"
  | "restart"
  | "unreadable"
  | "old record";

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

export async function oneBadAnswer(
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
    return { exit: await within(run, 60_000), output: run.output() };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

export function endsHeld(endings: Array<[Ending, Supervisor]>): void {
  it.for(endings)(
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
}
