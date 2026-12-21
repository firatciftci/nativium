import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { cluster, reached, within } from "./scheduler-fixture.ts";
import { shims } from "./scheduler-held-fixture.ts";
import { endsHeld } from "./scheduler-unlisted-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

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

describe("a job whose processes nobody can list", () => {
  endsHeld([
    ["unreadable", "group"],
    ["old record", "group"],
  ]);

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
});
