import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cluster,
  killAll,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";
import { canceled, shims } from "./scheduler-held-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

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
    await within(run, 60_000);
    if (isRestarted) {
      worker.kill("SIGKILL");
      await scheduler.worker("w1", options);
    }
    const next = waiting(room === "gate" ? ["--class", "gate"] : [], 120);
    const waited = await within(next, 60_000);
    rmSync(flag);
    const after = waiting([], 1200);
    return {
      waited,
      output: `${next.output()}\n${log()}`,
      after: await within(after, 60_000),
    };
  } finally {
    killAll(pid);
    scheduler.stop();
  }
}

const ROOMS: Array<["slot" | "memory" | "gate", boolean]> = [
  ["slot", false],
  ["slot", true],
  ["memory", false],
  ["memory", true],
  ["gate", false],
];

describe("a job whose processes nobody can list", () => {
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
});
