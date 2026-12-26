import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  cluster,
  didHappen,
  hasJobKey,
  isAlive,
  JOB_KEY,
  mayRunOut,
  reached,
  within,
} from "./scheduler-fixture.ts";
import { hasSystemd } from "./scheduler-systemd-fixture.ts";

type Launch = "group" | "systemd" | "ssh";

function launchedBy(launch: Launch): {
  supervisor: "group" | "systemd";
  jobSsh?: string;
} {
  if (launch === "ssh") return { supervisor: "group", jobSsh: JOB_KEY };
  return { supervisor: launch };
}

export async function interruptedLaunch(
  fault: "die-unrecorded" | "die-recorded",
  plant: string,
  launch: Launch,
): Promise<{
  hasDied: boolean;
  exit: number | null;
  output: string;
  attempts: string;
}> {
  const scheduler = await cluster(plant, { scale: 0.2 });
  const first = await scheduler.worker("w1", {
    ...launchedBy(launch),
    env: { NATIVIUM_SCHEDULER_PLANT: `${fault},${plant}` },
  });
  const file = path.join(scheduler.root, "attempts");
  const go = path.join(scheduler.root, "go");
  const hasSecond = (): boolean =>
    existsSync(file) && readFileSync(file, "utf8").split("start").length > 2;
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo start >> ${file}; until [ -e ${go} ]; do sleep 0.1; done; echo end >> ${file}`,
  ]);
  const hasDied = await didHappen(() => !isAlive(first.pid ?? 0), 30_000);
  if (fault === "die-recorded" || plant !== "")
    await reached(
      () => existsSync(file) && readFileSync(file, "utf8").includes("start"),
      5000,
      run.output,
    );
  await scheduler.worker("w1", launchedBy(launch));
  await mayRunOut(
    "kept arms: a second attempt must not start its command beside the first",
    didHappen(hasSecond, plant === "" ? 12_000 : 60_000),
  );
  writeFileSync(go, "");
  const exit = await within(run, 90_000);
  scheduler.stop();
  return {
    hasDied,
    exit,
    output: run.output(),
    attempts: readFileSync(file, "utf8").trim().replaceAll("\n", " "),
  };
}

export async function unrecordedLauncher(
  plant: string,
  launch: Launch,
  isMisnamed = false,
): Promise<{ hasEnded: boolean; hasRun: boolean }> {
  const scheduler = await cluster(plant, {
    scale: launch === "ssh" ? 0.1 : undefined,
  });
  const file = path.join(scheduler.root, "ran");
  await scheduler.worker("w1", launchedBy(launch));
  const run = scheduler.run(["--", "sh", "-c", `echo ran > ${file}; sleep 60`]);
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const launched = (): RegExpExecArray | null =>
    /launched 1-1 unrecorded \((\d+), ([^)]+)\)/.exec(log());
  await reached(() => launched() != null, 20_000, log);
  const [, pid = "0", unit = ""] = launched() ?? [];
  if (unit === "" || (launch !== "systemd" && pid === "0"))
    throw new Error(`the launch by ${launch} gave no process`);
  if (isMisnamed) {
    const record = path.join(scheduler.root, "w1", "jobs", "1-1", "local.json");
    writeFileSync(
      `${record}.new`,
      JSON.stringify({ pid: 1, leader: null, unit: "nativium-job-other" }),
    );
    renameSync(`${record}.new`, record);
  }
  const isUp = (): boolean =>
    launch !== "systemd"
      ? isAlive(Number(pid))
      : spawnSync("systemctl", ["--user", "is-active", "--quiet", unit])
          .status === 0;
  const hasEnded = await didHappen(
    () => !isUp(),
    isMisnamed ? 10_000 : launch === "ssh" ? 45_000 : 25_000,
  );
  if (launch !== "systemd" && !hasEnded) process.kill(-Number(pid), "SIGKILL");
  else if (!hasEnded)
    spawnSync("systemctl", ["--user", "kill", "--signal=SIGKILL", unit]);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { hasEnded, hasRun: existsSync(file) };
}

export const available = { group: true, systemd: hasSystemd, ssh: hasJobKey };
