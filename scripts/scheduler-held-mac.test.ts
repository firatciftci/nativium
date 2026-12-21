import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import {
  cluster,
  killAll,
  mayRunOut,
  pids,
  reached,
  within,
} from "./scheduler-fixture.ts";
import { described, strayAfterCut } from "./scheduler-held-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held-mac";

async function pastBrokenTool(
  plant: string,
  fault: "fails" | "is gone" | "can't be built",
): Promise<{
  left: Array<string>;
  exits: Array<number | null>;
  hasRun: Array<boolean>;
  hasNextStarted: boolean;
  strayAtNext: string | null;
  builds: number;
  output: string;
}> {
  const isKeptBack = fault === "can't be built" || plant === "no-tool-rebuild";
  const scheduler = await cluster(plant, {
    scale: fault === "fails" || isKeptBack ? 0.2 : 1,
  });
  const temporary = path.join(scheduler.root, "tmp");
  const down = path.join(scheduler.root, "down");
  const failed = path.join(scheduler.root, "failed");
  const file = path.join(scheduler.root, "pids");
  const family = path.join(scheduler.root, "w1/jobs/1-1/family");
  const bin = path.join(scheduler.root, "bin");
  const calls = path.join(scheduler.root, "calls");
  mkdirSync(temporary);
  mkdirSync(bin);
  writeFileSync(
    path.join(bin, "xcrun"),
    `#!/bin/sh\n[ "$1" = swiftc ] || exec /usr/bin/xcrun "$@"\necho build >> ${calls}\n[ -e ${down} ] && { echo "no space left" >&2; exit 1; }\nexec /usr/bin/xcrun "$@"\n`,
    { mode: 0o755 },
  );
  await scheduler.worker("w1", {
    devices: "sn-ios=ios:1",
    env: { TMPDIR: temporary, PATH: `${bin}:${process.env.PATH ?? ""}` },
  });
  const tools = path.join(temporary, "nativium-footprint");
  const digest = readdirSync(tools).find((name) => !name.includes("-"));
  if (digest == null) throw new Error("the worker built no footprint tool");
  const tool = path.join(tools, digest, "nativium-footprint");
  if (fault === "fails") {
    renameSync(tool, `${tool}.real`);
    writeFileSync(
      tool,
      `#!/bin/sh\n[ -e ${down} ] && { cat > /dev/null; touch ${failed}; exit 1; }\nexec ${tool}.real\n`,
      { mode: 0o755 },
    );
  }
  const orphan = `const fs = require("node:fs"); const timer = setInterval(() => { let saved = ""; try { saved = fs.readFileSync(${JSON.stringify(family)}, "utf8"); } catch {} if (!saved.includes('"pid":' + process.pid + ",")) return; clearInterval(timer); fs.writeFileSync(${JSON.stringify(down)}, ""); const child = require("node:child_process").spawn("/bin/sleep", ["100"], { detached: true, stdio: "ignore" }); fs.writeFileSync(${JSON.stringify(file)}, String(child.pid)); process.exit(0); }, 20);`;
  if (fault !== "fails") rmSync(tool);
  if (fault === "can't be built") writeFileSync(down, "");
  const run = scheduler.run([
    "--device",
    "sn-ios",
    "--",
    ...(fault === "fails" ? [process.execPath, "-e", orphan] : ["echo", "ran"]),
  ]);
  try {
    if (fault === "fails") {
      await reached(() => pids(file).length === 1, 60_000, run.output);
      await reached(() => existsSync(failed), 20_000, run.output);
      if (plant === "unmeasured-as-whole") await within(run, 90_000);
      else await delay(1000);
      rmSync(down);
    }
    const exit = await within(run, 90_000);
    const next = scheduler.run([
      "--device",
      "sn-ios",
      "--wait",
      "100",
      "--",
      "sh",
      "-c",
      `if [ -e ${file} ]; then pid=$(cat ${file}); if [ "$pid" -gt 1 ]; then kill -0 "$pid" && echo "stray running" || echo "stray gone"; fi; fi; echo ran`,
    ]);
    const second = await (isKeptBack
      ? mayRunOut(
          "no-tool-rebuild control, and the arm whose tool can't be built: the device stays held",
          within(next, 10_000),
        )
      : within(next, 90_000));
    return {
      left: pids(file).flatMap((pid) => described(pid)),
      exits: [exit, second],
      hasRun: [run, next].map((each) => /^ran$/m.test(each.output())),
      hasNextStarted: next.output().includes("started on w1-host"),
      strayAtNext: /^stray (.+)$/m.exec(next.output())?.[1] ?? null,
      builds: readFileSync(calls, "utf8").trim().split("\n").length,
      output: run.output() + next.output(),
    };
  } finally {
    killAll(file);
    scheduler.stop();
  }
}

describe("a Mac job whose processes nobody can list", () => {
  it(
    "has every process killed though its worker was frozen while it listed the environment of every process, which cut that answer off, and the control that takes the cut answer for a whole one leaves one running",
    { timeout: 120_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        strayAfterCut("", "environment"),
        strayAfterCut("cut-as-whole", "environment"),
      ]);
      expect(kept.left, kept.output).toEqual([]);
      expect(planted.left, planted.output).toHaveLength(1);
    },
  );

  it(
    "has a system program its parent left behind killed before its device is passed on though the footprint tool fails, and the control that takes the list without it for a whole answer leaves the program running",
    { timeout: 180_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        pastBrokenTool("", "fails"),
        pastBrokenTool("unmeasured-as-whole", "fails"),
      ]);
      expect(kept.left, kept.output).toEqual([]);
      expect(kept.exits, kept.output).toEqual([0, 0]);
      expect(kept.hasRun[1], kept.output).toBe(true);
      expect(kept.strayAtNext, kept.output).toBe("gone");
      expect(planted.left, planted.output).toHaveLength(1);
      expect(planted.strayAtNext, planted.output).toBe("running");
    },
  );

  it(
    "isn't held when the footprint tool is deleted while the worker runs, since the worker builds it again, and the control that never does holds the device",
    { timeout: 180_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        pastBrokenTool("", "is gone"),
        pastBrokenTool("no-tool-rebuild", "is gone"),
      ]);
      expect(kept.exits, kept.output).toEqual([0, 0]);
      expect(kept.hasRun, kept.output).toEqual([true, true]);
      expect(planted.exits, planted.output).toEqual([75, null]);
      expect(planted.hasRun, planted.output).toEqual([true, false]);
      expect(planted.hasNextStarted, planted.output).toBe(false);
      expect(planted.builds, planted.output).toBe(1);
    },
  );

  it(
    "is held under a line that names the footprint tool and the compiler's error when the tool is gone and can't be built again",
    { timeout: 180_000 },
    async ({ expect }) => {
      const { exits, hasRun, hasNextStarted, output } = await pastBrokenTool(
        "",
        "can't be built",
      );
      expect(exits, output).toEqual([75, null]);
      expect(hasRun, output).toEqual([true, false]);
      expect(hasNextStarted, output).toBe(false);
      expect(output).toMatch(
        /job 1 is over on w1-host, but the footprint tool failed for 30 s \(it's gone and can't be built again: .*xcrun swiftc.*\), so nothing shows its processes are gone/,
      );
    },
  );
});
