import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { Scheduler } from "./scheduler-fixture.ts";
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

export type Supervisor = "group" | "systemd";

export function shims(
  root: string,
  supervisor: Supervisor,
  failing: string,
): { PATH: string } {
  const dir = path.join(root, "shims");
  mkdirSync(dir);
  const [lister, real] =
    supervisor === "group"
      ? ["ps", "/bin/ps"]
      : ["systemctl", "/usr/bin/systemctl"];
  writeFileSync(
    path.join(dir, lister),
    `#!/bin/sh\n${failing}\nexec ${real} "$@"\n`,
    { mode: 0o755 },
  );
  return { PATH: `${dir}:${process.env.PATH ?? ""}` };
}

export async function canceled(scheduler: Scheduler): Promise<void> {
  const client = scheduler.cancel(1);
  if ((await client.done) !== 0)
    throw new Error(`the cancel failed: ${client.output()}`);
}

export async function frozen(
  scheduler: Scheduler,
  answered: string,
  ms: number,
): Promise<void> {
  const pid = Number(
    readFileSync(path.join(scheduler.root, "w1", "worker.pid"), "utf8"),
  );
  process.kill(pid, "SIGSTOP");
  try {
    await delay(ms);
    if (!existsSync(answered))
      throw new Error("the answer wasn't whole while the worker was frozen");
  } finally {
    process.kill(pid, "SIGCONT");
  }
}

export function described(pid: number): Array<string> {
  const { stdout } = spawnSync(
    "ps",
    ["-o", "pid=,ppid=,pgid=,stat=,lstart=,command=", "-p", String(pid)],
    { encoding: "utf8" },
  );
  return isAlive(pid) ? [stdout.trim()] : [];
}

export async function strayAfterCut(
  plant: string,
  listing: "processes" | "environment",
): Promise<{ left: Array<string>; output: string }> {
  const isEnvironment = listing === "environment";
  const scheduler = await cluster(
    `${isEnvironment ? "no-periodic-sample" : "unmarked,rss-peak"},${plant}`,
    { scale: 0.3 },
  );
  const flag = path.join(scheduler.root, "cut");
  const hit = path.join(scheduler.root, "hit");
  const answered = path.join(scheduler.root, "answered");
  const other = path.join(scheduler.root, "other");
  const file = path.join(scheduler.root, "pids");
  const family = path.join(scheduler.root, "w1/jobs/1-1/family");
  const asks = isEnvironment ? "-A -wwE" : "-A -o";
  await scheduler.worker("w1", {
    env: shims(
      scheduler.root,
      "group",
      `${isEnvironment ? `[ "$1 $2" = "-A -o" ] && { /bin/ps "$@"; status=$?; sleep 0.3; touch ${other}; exit $status; }` : ""}
[ "$1 $2" = "${asks}" ] && rm ${flag} 2>/dev/null && { /bin/ps "$@" > ${hit}.whole; head -n 3 ${hit}.whole; ${isEnvironment ? `until [ -e ${other} ]; do sleep 0.05; done; sleep 0.2; ` : ""}touch ${hit}; sleep 2; sed -n 4p ${hit}.whole; touch ${answered}; exit 0; }`,
    ),
  });
  if (isEnvironment) writeFileSync(flag, "");
  const stray = `const { spawn } = require("node:child_process"); const stray = spawn(process.execPath, ["-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync(${JSON.stringify(file)}, String(stray.pid)); stray.unref();`;
  const parent = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(stray)}], { detached: true, stdio: "ignore" }).unref(); setTimeout(() => {}, 3000);`;
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    isEnvironment ? parent : `${stray} setInterval(() => {}, 1000);`,
  ]);
  try {
    await reached(() => pids(file).length === 1, 60_000, run.output);
    if (!isEnvironment) {
      await reached(
        () =>
          existsSync(family) &&
          readFileSync(family, "utf8").includes(`"pid":${pids(file)[0]},`),
        30_000,
        run.output,
      );
      writeFileSync(flag, "");
    }
    await reached(() => existsSync(hit), 60_000, run.output);
    await frozen(scheduler, answered, 6500);
    if (!isEnvironment) {
      await delay(1500);
      await canceled(scheduler);
    }
    await within(run, 60_000);
    await mayRunOut(
      "cut-as-whole control: it leaves one process running",
      didHappen(() => pids(file).every((pid) => !isAlive(pid)), 5000),
    );
    return {
      left: pids(file).flatMap((pid) => described(pid)),
      output: run.output(),
    };
  } finally {
    killAll(file);
    scheduler.stop();
  }
}
