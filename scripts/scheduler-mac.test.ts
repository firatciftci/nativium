import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { cappedJob, peakOf } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  hasJobKey,
  JOB_KEY,
  reached,
  within,
} from "./scheduler-fixture.ts";

async function footprintPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 2000 });
  const file = path.join(scheduler.root, "mapped");
  const mapped = path.join(scheduler.root, "touched");
  const release = path.join(scheduler.root, "release");
  writeFileSync(file, Buffer.alloc(300e6, 1));
  const run = scheduler.run([
    "--",
    "/usr/bin/python3",
    "-I",
    "-c",
    `import mmap, os, time\nf = open(${JSON.stringify(file)}, "rb")\nm = mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ)\ns = sum(m[i] for i in range(0, len(m), 16384))\nopen(${JSON.stringify(mapped)}, "w").close()\nprint("mapped", len(m))\nwhile not os.path.exists(${JSON.stringify(release)}): time.sleep(0.05)`,
  ]);
  await reached(() => existsSync(mapped), 30_000, run.output);
  await delay(3000);
  writeFileSync(release, "");
  const exit = await within(run, 30_000);
  scheduler.stop();
  return peakOf({ exit, output: run.output() }, "mapped 300000000");
}

function viaJobKey(command: string): string {
  try {
    return execFileSync(
      "/usr/bin/ssh",
      [
        "-T",
        "-i",
        JOB_KEY,
        "-o",
        "BatchMode=yes",
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        `UserKnownHostsFile=${JOB_KEY}.known_hosts`,
        "localhost",
        command,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 },
    );
  } catch (error) {
    const { stdout = "", stderr = "" } = error as {
      stdout?: string;
      stderr?: string;
    };
    return `${stdout}${stderr}`;
  }
}

function responsibleOf(output: string): number {
  const pid = /^pid \d+ responsible (\d+) /m.exec(output)?.[1];
  if (pid == null)
    throw new Error(`the probe named no responsible process:\n${output}`);
  return Number(pid);
}

async function tccRequest(
  plant: string,
): Promise<{ output: string; own: number }> {
  const scheduler = await cluster(plant, { scale: 1 });
  await scheduler.worker("w1", { jobSsh: JOB_KEY });
  const probe = path.join(scheduler.root, "tcc-probe");
  execFileSync("xcrun", [
    "swiftc",
    "-O",
    path.join(import.meta.dirname, "scheduler", "tcc-probe.swift"),
    "-o",
    probe,
  ]);
  const own = responsibleOf(execFileSync(probe, { encoding: "utf8" }));
  const run = scheduler.run([
    "--",
    probe,
    ...(plant === "" ? ["request"] : []),
  ]);
  await within(run, 20_000);
  scheduler.stop();
  return { output: run.output(), own };
}

describe("the scheduler", () => {
  it.runIf(hasJobKey)(
    "runs a Mac job over ssh to localhost, so an Apple platform binary is responsible for it and a microphone request is denied within a second with no TCC prompt, and the control that spawns it directly leaves it the worker's responsibility",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        tccRequest(""),
        tccRequest("no-job-ssh"),
      ]);
      expect(kept.output).toMatch(
        /^pid \d+ responsible \d+ \/usr\/libexec\/sshd-session$/m,
      );
      expect(responsibleOf(kept.output)).not.toBe(kept.own);
      const elapsed = Number(
        /^microphone denied in (\d+) ms$/m.exec(kept.output)?.[1] ?? -1,
      );
      expect(elapsed, kept.output).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThan(1000);
      expect(responsibleOf(planted.output), planted.output).toBe(planted.own);
      expect(viaJobKey("id")).toContain('job launcher: refused "id"');
    },
  );

  it.runIf(process.platform === "darwin")(
    "kills a Mac job that holds 768 MB for 10 s on a 200 MB budget, sampling its tree every second, and the control that samples only with each poll lets it finish",
    async ({ expect }) => {
      const held = {
        scale: 1,
        held: "const held = Buffer.alloc(768e6, 1); setTimeout(() => held.length, 10_000)",
      };
      const [kept, planted] = await Promise.all([
        cappedJob("", "group", held),
        cappedJob("poll-sample", "group", held),
      ]);
      expect(kept.exit, kept.output).toBe(75);
      expect(kept.output).toMatch(
        /scheduler: infrastructure failure: job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the worker after it stayed above its cap for 5 s/,
      );
      expect(planted.exit, planted.output).toBe(0);
    },
  );

  it.runIf(process.platform === "darwin")(
    "measures a Mac job by its physical footprint, not the file pages it maps, and the control that sums resident memory counts the mapped file",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        footprintPeak(""),
        footprintPeak("rss-peak"),
      ]);
      expect(kept).toBeLessThan(100);
      expect(planted - kept).toBeGreaterThan(200);
    },
    90_000,
  );
});
