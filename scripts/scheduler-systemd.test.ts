import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it, onTestFinished } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  doesTreeOutliveStoppedClient,
  leakedEnvironment,
  measuredCpu,
  mustStart,
  peakOf,
} from "./scheduler-arms-fixture.ts";
import { cluster } from "./scheduler-fixture.ts";

async function cachedPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "systemd" });
  const file = path.join(scheduler.root, "cached");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `set -e; head -c 400000000 /dev/zero > ${file}; echo "cached $(cat ${file} | wc -c | tr -d ' ') bytes"; sleep 2; rm ${file}`,
  ]);
  const exit = await run.done;
  scheduler.stop();
  return peakOf({ exit, output: run.output() }, "cached 400000000 bytes");
}

if (process.platform === "linux")
  process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.() ?? 0}`;

const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

async function overshootingPair(
  plant: string,
): Promise<{
  exits: Array<number | null>;
  output: string;
  after: number | null;
  available: number;
}> {
  const scheduler = await cluster(plant, { scale: 1 });
  const slice = `nativium-test${randomBytes(4).toString("hex")}.slice`;
  onTestFinished(() => {
    spawnSync("systemctl", ["--user", "stop", slice]);
    spawnSync("systemctl", ["--user", "revert", slice]);
  });
  await scheduler.worker("w1", {
    supervisor: "systemd",
    memory: 8000,
    slice,
    jobsMemory: 600,
  });
  const started = path.join(scheduler.root, "started");
  const hog = (): Run =>
    scheduler.run([
      "--mem",
      "400",
      "--",
      process.execPath,
      "-e",
      `console.log("started"); const fs = require("node:fs"); fs.mkdirSync(${JSON.stringify(started)}, { recursive: true }); fs.writeFileSync(${JSON.stringify(started)} + "/" + process.pid, ""); const wait = () => fs.readdirSync(${JSON.stringify(started)}).length < 2 ? setTimeout(wait, 50) : hold(); const hold = () => { const held = Buffer.alloc(450e6, 1); setTimeout(() => held.length, 6000); }; wait();`,
    ]);
  const runs = [hog(), hog()];
  const exits = await Promise.all(runs.map(async (run) => run.done));
  for (const run of runs) mustStart(run.output());
  const available =
    Number(
      /^MemAvailable:\s+(\d+)/m.exec(
        readFileSync("/proc/meminfo", "utf8"),
      )?.[1] ?? 0,
    ) / 1024;
  const next = scheduler.run(["--mem", "100", "--", "true"]);
  const after = await next.done;
  scheduler.stop();
  return {
    exits,
    output: runs.map((run) => run.output()).join(""),
    after,
    available,
  };
}

async function pastCap(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant, { scale: 1 });
  const slice = `nativium-test${randomBytes(4).toString("hex")}.slice`;
  onTestFinished(() => {
    spawnSync("systemctl", ["--user", "stop", slice]);
    spawnSync("systemctl", ["--user", "revert", slice]);
  });
  await scheduler.worker("w1", {
    supervisor: "systemd",
    memory: 8000,
    slice,
    jobsMemory: 2000,
  });
  const run = scheduler.run([
    "--mem",
    "200",
    "--",
    process.execPath,
    "-e",
    "const held = Buffer.alloc(450e6, 1); setTimeout(() => held.length, 4000);",
  ]);
  const exit = await run.done;
  scheduler.stop();
  return { exit, output: run.output() };
}

function cgroupMemoryOf(
  plant: string,
  group: string,
): { empty: number; group: number; root: number } {
  const code = `const { cgroupMemory } = await import(${JSON.stringify(path.join(process.cwd(), "scripts", "scheduler", "cgroups.ts"))}); const empty = cgroupMemory(""); const group = cgroupMemory(${JSON.stringify(group)}); const root = cgroupMemory("/"); process.stdout.write(JSON.stringify({ empty, group, root }));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as { empty: number; group: number; root: number };
}

describe("the scheduler", () => {
  it.runIf(hasSystemd)(
    "counts no memory for a systemd unit whose cgroup is gone, as when it was killed before its first sample, and the control that reads the empty path counts the whole host's memory",
    ({ expect }) => {
      const own = (
        /^0::(.+)$/m.exec(readFileSync("/proc/self/cgroup", "utf8"))?.[1] ?? ""
      ).trim();
      const kept = cgroupMemoryOf("", own);
      expect(kept.group).toBeGreaterThan(0);
      expect(kept.empty).toBe(0);
      const planted = cgroupMemoryOf("root-cgroup", own);
      expect(planted.empty).toBeGreaterThan(0);
      expect(Math.abs(planted.empty - planted.root)).toBeLessThan(
        planted.root / 10,
      );
    },
  );

  it.runIf(hasSystemd)(
    "keeps two jobs that both overshoot their budget inside the jobs slice, which kills one when together they reach its limit, while the worker keeps running jobs, and the control without the slice lets both finish",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        overshootingPair(""),
        overshootingPair("no-jobs-slice"),
      ]);
      expect(
        kept.exits.filter((exit) => exit !== 0).length,
        kept.output,
      ).toBeGreaterThanOrEqual(1);
      expect(kept.output).toMatch(
        /the kernel killed job \d+ on w1-host when the jobs there together reached nativium-test[0-9a-f]+\.slice's memory limit: peak \d+ MB, (?:over|within) its 400 MB budget \(cap 600 MB\)/,
      );
      for (const [, peak = ""] of kept.output.matchAll(
        /scheduler: peak memory (\d+) MB/g,
      ))
        expect(Number(peak)).toBeLessThanOrEqual(600);
      expect(kept.after, kept.output).toBe(0);
      expect(kept.available).toBeGreaterThan(2000);
      expect(planted.exits, planted.output).toEqual([0, 0]);
    },
    120_000,
  );

  it.runIf(hasSystemd)(
    "lets a job inside the jobs slice run past its 1.5 times budget cap with a problem line, since the slice holds the host, and the control that keeps the per-job cap there kills it as infrastructure",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        pastCap(""),
        pastCap("slice-job-cap"),
      ]);
      expect(kept.exit, kept.output).toBe(0);
      expect(kept.output).toMatch(
        /scheduler: problem: job \d+ passed its memory cap: \d+ MB, over its 300 MB cap \(1\.5 × budget 200 MB\); nativium-test[0-9a-f]+\.slice holds the host, so it runs on/,
      );
      expect(planted.exit, planted.output).toBe(75);
      expect(planted.output).toMatch(
        /scheduler: infrastructure failure: job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB/,
      );
    },
    90_000,
  );

  it.runIf(hasSystemd)(
    "stops a job's whole systemd unit when its client stops, and the control that kills only the unit's main process leaves its child",
    async ({ expect }) => {
      expect(await doesTreeOutliveStoppedClient("", "systemd")).toBe(false);
      expect(
        await doesTreeOutliveStoppedClient("process-tree", "systemd"),
      ).toBe(true);
    },
  );

  it.runIf(hasSystemd)(
    "counts a systemd job's anonymous memory in its peak, not the page cache of files it writes, and the control that counts the unit's whole MemoryCurrent counts the cache",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        cachedPeak(""),
        cachedPeak("cache-peak"),
      ]);
      expect(kept).toBeLessThan(150);
      expect(planted - kept).toBeGreaterThan(200);
    },
  );

  it.runIf(hasSystemd)(
    "records a systemd job's CPU seconds from its unit, and the control that skips it records none",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        measuredCpu("", "systemd", { hasDevice: false }),
        measuredCpu("no-job-cpu", "systemd", { hasDevice: false }),
      ]);
      expect(kept.own).toBeGreaterThanOrEqual(2);
      expect(planted.own).toBeLessThan(1);
    },
  );

  it.runIf(hasSystemd)(
    "runs a systemd job without the user manager's environment, and the control that inherits it passes XDG_RUNTIME_DIR through",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        leakedEnvironment("", "systemd"),
        leakedEnvironment("inherit-env", "systemd"),
      ]);
      expect(kept).toBe("leak= runtime=");
      expect(planted).toMatch(/^leak= runtime=\/run\//);
    },
  );
});
