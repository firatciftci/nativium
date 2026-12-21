import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  killAll,
  pids,
  reached,
} from "./scheduler-fixture.ts";
import { canceled, shims } from "./scheduler-held-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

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
  const run = scheduler.run(["--", "sh", "-c", "echo started; exec sleep 30"]);
  const record = path.join(scheduler.root, "w1", "jobs", "1-1", "launch.json");
  const leader = (): unknown =>
    (JSON.parse(readFileSync(record, "utf8")) as { leader: unknown }).leader;
  try {
    await reached(() => existsSync(record), 60_000, run.output);
    if (leader() != null) throw new Error("the launcher was named at once");
    await reached(() => run.output().includes("started\n"), 60_000, run.output);
    rmSync(flag);
    return await didHappen(() => leader() != null, 10_000);
  } finally {
    run.child.kill("SIGKILL");
    await delay(100);
    scheduler.stop();
  }
}

describe("a job whose processes nobody can list", () => {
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
