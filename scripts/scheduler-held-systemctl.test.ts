import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Supervisor } from "./scheduler-held-fixture.ts";
import {
  cluster,
  didHappen,
  killAll,
  mayRunOut,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";
import { canceled, shims } from "./scheduler-held-fixture.ts";
import { hasSystemd, SUPERVISORS } from "./scheduler-systemd-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

function answeredFrom(pid: string): string {
  return String.raw`case "$*" in *ActiveState*) if [ -s ${pid} ]; then [ -n "$(tr -d '\0' < /proc/$(cat ${pid})/cmdline)" ] && echo active || echo inactive; exit 0; fi ;; esac 2>/dev/null`;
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
      : `${answeredFrom(pid)}\n[ "$2" = stop ] && rm ${flag} 2>/dev/null && { echo >> ${hit}; echo "can't answer" >&2; exit 1; }`;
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
    await reached(() => hits() > 0, 60_000, run.output);
    rmSync(flag, { force: true });
    const exit = await mayRunOut(
      "one-sigterm control: its job may never end",
      within(run, 20_000),
    );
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
    env: shims(
      scheduler.root,
      "systemd",
      `${answeredFrom(pid)}\nif ${hung}; then exec sleep 90; fi`,
    ),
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
    const exit = await mayRunOut(
      "trusted-stop control: it waits on for the stop that hangs",
      within(run, 20_000),
    );
    await delay(500);
    return { exit, output: run.output(), status: scheduler.status() };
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
  const run = scheduler.run([
    "--mem",
    "500",
    "--",
    "sh",
    "-c",
    "echo started; exec sleep 60",
  ]);
  const ledger = new DatabaseSync(
    path.join(scheduler.root, "state", "ledger.db"),
    { readOnly: true },
  );
  const live = (): unknown =>
    ledger.prepare("SELECT live FROM jobs WHERE id = 1").get()?.live;
  try {
    await reached(() => run.output().includes("started\n"), 60_000, run.output);
    await reached(
      () => existsSync(hit) && readFileSync(hit, "utf8").length > 2,
      60_000,
      run.output,
    );
    await mayRunOut(
      "kept arm: a sample nobody answered must not be recorded",
      didHappen(() => live() != null, 6000),
    );
    return live();
  } finally {
    ledger.close();
    run.child.kill("SIGKILL");
    scheduler.stop();
  }
}

describe("a job whose processes nobody can list", () => {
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
});
