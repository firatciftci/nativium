import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it, onTestFinished } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cappedJob,
  cluster,
  doesTreeOutliveStoppedClient,
  leakedEnvironment,
  measuredCpu,
  within,
} from "./scheduler-fixture.ts";

async function shortPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant, { scale: 1 });
  await scheduler.worker("w1", { supervisor: "systemd", memory: 8000 });
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    "setTimeout(() => { const held = Buffer.alloc(1000e6, 1); setTimeout(() => held.length, 200); }, 1500)",
  ]);
  await within(run.done, 30_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

async function cachedPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { supervisor: "systemd" });
  const file = path.join(scheduler.root, "cached");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `head -c 400000000 /dev/zero > ${file}; cat ${file} > /dev/null; sleep 2; rm ${file}`,
  ]);
  await within(run.done, 20_000);
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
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
      `const fs = require("node:fs"); fs.mkdirSync(${JSON.stringify(started)}, { recursive: true }); fs.writeFileSync(${JSON.stringify(started)} + "/" + process.pid, ""); const wait = () => fs.readdirSync(${JSON.stringify(started)}).length < 2 ? setTimeout(wait, 50) : hold(); const hold = () => { const held = Buffer.alloc(450e6, 1); setTimeout(() => held.length, 6000); }; wait();`,
    ]);
  const runs = [hog(), hog()];
  const exits = await Promise.all(
    runs.map(async (run) => within(run.done, 60_000)),
  );
  const available =
    Number(
      /^MemAvailable:\s+(\d+)/m.exec(
        readFileSync("/proc/meminfo", "utf8"),
      )?.[1] ?? 0,
    ) / 1024;
  const next = scheduler.run(["--mem", "100", "--", "true"]);
  const after = await within(next.done, 30_000);
  scheduler.stop();
  return {
    exits,
    output: runs.map((run) => run.output()).join(""),
    after,
    available,
  };
}

function cgroupMemoryOf(plant: string, group: string): number {
  const code = `const { cgroupMemory } = await import(${JSON.stringify(path.join(process.cwd(), "scripts", "scheduler", "cgroups.ts"))}); process.stdout.write(String(cgroupMemory(${JSON.stringify(group)})));`;
  return Number(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  );
}

describe("the scheduler", () => {
  it.runIf(hasSystemd)(
    "counts no memory for a systemd unit whose cgroup is gone, as when it was killed before its first sample, and the control that reads the empty path counts the whole host's memory",
    ({ expect }) => {
      const own = (
        /^0::(.+)$/m.exec(readFileSync("/proc/self/cgroup", "utf8"))?.[1] ?? ""
      ).trim();
      const mine = cgroupMemoryOf("", own);
      expect(mine).toBeGreaterThan(0);
      expect(cgroupMemoryOf("", "")).toBe(0);
      expect(cgroupMemoryOf("root-cgroup", "")).toBeGreaterThan(mine);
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
      expect(kept).toBeGreaterThanOrEqual(0);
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
    "reports a systemd job that holds 1000 MB for 200 ms at no less than 950 MB, and the control that samples only with each poll misses it in at least one of four runs",
    async ({ expect }) => {
      const [kept = -1, ...planted] = await Promise.all([
        shortPeak(""),
        ...Array.from({ length: 4 }, async () => shortPeak("slow-peak")),
      ]);
      expect(kept).toBeGreaterThanOrEqual(950);
      expect(Math.min(...planted)).toBeLessThan(950);
    },
    90_000,
  );

  it.runIf(hasSystemd)(
    "kills a systemd job at its unit's MemoryMax of 1.5 times its budget and reports it as exceeding its memory cap, not as a worker restart, and the control without the cap lets it finish",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        cappedJob("", "systemd"),
        cappedJob("no-memory-cap", "systemd"),
      ]);
      expect(kept.exit, kept.output).toBe(137);
      expect(kept.output).toMatch(
        /job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the kernel at its unit's MemoryMax/,
      );
      expect(kept.output).not.toContain("worker stopped or restarted");
      expect(planted.exit, planted.output).toBe(0);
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
