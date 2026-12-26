import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it, onTestFinished } from "vitest";
import {
  cluster,
  didHappen,
  isAlive,
  mayRunOut,
  reached,
  ROOTS,
  within,
} from "./scheduler-fixture.ts";

function unrunLog(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "unrun-log-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return path.join(dir, "log");
}

async function ranUnder(
  mode: string,
  log: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster("", { unrun: { mode, log } });
  await scheduler.worker("w1");
  const run = scheduler.run(["--", "sh", "-c", "echo ran; exit 3"]);
  const exit = await within(run, 20_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

function kindsIn(log: string): Array<string> {
  return readFileSync(log, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const fields = line.split("\t", 4);
      return `${fields[0]} ${fields[3]}`;
    });
}

describe("the scheduler fixture", () => {
  it("ends a planted job before its command, with exit 0 or as infrastructure, and the counting mode runs it", async ({
    expect,
  }) => {
    const log = unrunLog();
    const counted = await ranUnder("count", log);
    expect(counted.exit, counted.output).toBe(3);
    expect(counted.output).toMatch(/^ran$/m);
    const quiet = await ranUnder("exit-0", log);
    expect(quiet.exit, quiet.output).toBe(0);
    expect(quiet.output).not.toMatch(/^ran$/m);
    const failed = await ranUnder("infrastructure", log);
    expect(failed.exit, failed.output).toBe(75);
    expect(failed.output).toContain("the planted job never ran its command");
    expect(failed.output).not.toMatch(/^ran$/m);
    expect(kindsIn(log)).toEqual(
      [1, 2, 3].flatMap((arm) => [
        `arm ${arm}`,
        `planted ${arm}`,
        `job ${arm}`,
      ]),
    );
  });

  it("plants only the cluster a pass names, and runs the jobs of the others", async ({
    expect,
  }) => {
    const log = unrunLog();
    const first = await ranUnder("exit-0:2", log);
    expect(first.exit, first.output).toBe(3);
    const second = await ranUnder("exit-0:2", log);
    expect(second.exit, second.output).toBe(0);
    const third = await ranUnder("exit-0:2", log);
    expect(third.exit, third.output).toBe(3);
    expect(kindsIn(log)).toEqual([
      "arm 1",
      "arm 2",
      "planted 2",
      "job 2",
      "arm 3",
    ]);
  });

  it("throws with what the job printed when an arm never reaches its point, and fails a wait for a job that never ends, unless the test allows that wait to run out", async ({
    expect,
  }) => {
    await expect(
      reached(
        () => false,
        100,
        () => "all it printed",
      ),
    ).rejects.toThrow(/never reached what it measures[\s\S]*all it printed/);
    expect(await didHappen(() => false, 100)).toBe(false);
    const endless = new Promise<number>(() => {});
    await expect(within(endless, 100)).rejects.toThrow(
      "it didn't end within 100 ms",
    );
    expect(
      await mayRunOut("the job never ends", within(endless, 100)),
    ).toBeNull();
    await expect(
      mayRunOut("only a wait may", Promise.reject(new Error("another fault"))),
    ).rejects.toThrow("another fault");
    expect(await within(Promise.resolve(0), 10_000)).toBe(0);
  });

  it("keeps a cluster's files off the disk on Linux, and removes the roots that ended runs left there, but not a living run's or a folder without its owner's process in the name", async ({
    expect,
  }) => {
    const leave = (name: string): string => {
      const root = path.join(ROOTS, name);
      mkdirSync(path.join(root, "w1"), { recursive: true });
      onTestFinished(() => {
        rmSync(root, { recursive: true, force: true });
      });
      return root;
    };
    const ended = leave(`nativium-scheduler-${spawnSync("true").pid}-ended1`);
    const kept = [
      leave(`nativium-scheduler-${process.pid}-living`),
      leave(`nativium-scheduler-other-${process.pid}`),
    ];
    const scheduler = await cluster("");
    scheduler.stop();
    expect(path.dirname(scheduler.root)).toBe(
      process.platform === "linux" ? "/tmp" : os.tmpdir(),
    );
    expect(existsSync(ended)).toBe(false);
    expect(kept.map((root) => existsSync(root))).toEqual([true, true]);
  }, 60_000);

  it("counts a process that has ended as gone though nobody has reaped it, which kill -0 doesn't, and its living parent as alive", async ({
    expect,
  }) => {
    const parent = spawn("sh", ["-c", "true & echo $!; exec sleep 30"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    onTestFinished(() => {
      parent.kill("SIGKILL");
    });
    const said = { text: "" };
    parent.stdout.on("data", (data) => {
      said.text += String(data);
    });
    await reached(
      () => said.text.endsWith("\n"),
      20_000,
      () => said.text,
    );
    const ended = Number(said.text);
    await reached(
      () => !isAlive(ended),
      20_000,
      () => `${ended} still counts as alive`,
    );
    expect(process.kill(ended, 0)).toBe(true);
    expect(isAlive(parent.pid ?? 0)).toBe(true);
  }, 60_000);
});
