import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { runProbe } from "./probe.ts";
import {
  children,
  guarded,
  killAll,
  made,
  mayRunOut,
  pids,
  within,
} from "./scheduler-fixture.ts";

const isInside = process.env.NATIVIUM_KILLS_INSIDE === "1";

function sleeper(): ChildProcess {
  const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  children.push(child);
  return child;
}

async function stopped(child: ChildProcess): Promise<void> {
  const exit = once(child, "exit");
  child.kill("SIGKILL");
  await exit;
}

async function exited(child: ChildProcess): Promise<number> {
  await once(child, "exit");
  return 0;
}

async function isSpared(child: ChildProcess): Promise<boolean> {
  const isRunning =
    (await mayRunOut(
      "a spared process never exits",
      within(exited(child), 500),
    )) == null;
  if (isRunning) await stopped(child);
  return isRunning;
}

function pidFile(pid: number | undefined): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "scheduler-kills-"));
  made.push(root);
  const file = path.join(root, "pids");
  writeFileSync(file, String(pid));
  return file;
}

async function sleeperAt(pid: number | undefined): Promise<ChildProcess> {
  let attempts = 50;
  while (attempts > 0) {
    attempts -= 1;
    spawnSync("sh", [
      "-c",
      'echo "$1" > /proc/sys/kernel/ns_last_pid',
      "sh",
      String(Number(pid) - 1),
    ]);
    const child = sleeper();
    if (child.pid === pid) return child;
    await stopped(child);
    await delay(100);
  }
  throw new Error(`no fresh process got pid ${String(pid)}`);
}

describe("the scheduler fixture's kills", () => {
  it("kills a process it recorded alive", async () => {
    const recorded = sleeper();
    const file = pidFile(recorded.pid);
    expect(pids(file)).toEqual([recorded.pid]);
    const exit = exited(recorded);
    killAll(file);
    expect(await within(exit, 5000)).toBe(0);
  });

  it("spares a process its pid file names that it never saw alive", async () => {
    const recorded = sleeper();
    const file = pidFile(recorded.pid);
    expect(pids(file)).toEqual([recorded.pid]);
    await stopped(recorded);
    const fresh = sleeper();
    writeFileSync(file, String(fresh.pid));
    killAll(file);
    expect(await isSpared(fresh)).toBe(true);
  });

  it.runIf(isInside)(
    "spares a fresh process given a recorded pid",
    async () => {
      const recorded = sleeper();
      const file = pidFile(recorded.pid);
      expect(pids(file)).toEqual([recorded.pid]);
      await stopped(recorded);
      await delay(1100);
      const fresh = await sleeperAt(recorded.pid);
      killAll(file);
      expect(await isSpared(fresh)).toBe(true);
    },
  );

  it.runIf(isInside)(
    "spares a fresh group given a guarded child's group id",
    async () => {
      const child = guarded(["-e", ""], {
        env: process.env,
        stdio: ["ignore", "ignore", "ignore"],
      });
      await once(child, "exit");
      const fresh = await sleeperAt(child.pid);
      expect(child.kill("SIGKILL")).toBe(false);
      expect(await isSpared(fresh)).toBe(true);
    },
  );

  it.runIf(process.platform === "linux" && !isInside)(
    "spares reused pids and group ids in a pid namespace",
    () => {
      const repo = path.join(import.meta.dirname, "..");
      runProbe(
        "unshare",
        [
          "--user",
          "--map-root-user",
          "--pid",
          "--fork",
          "--mount-proc",
          "sh",
          "-c",
          '"$@" & wait "$!"',
          "sh",
          process.execPath,
          path.join(repo, "node_modules", "vitest", "vitest.mjs"),
          "run",
          import.meta.filename,
        ],
        {
          cwd: repo,
          env: {
            ...process.env,
            FORCE_COLOR: "0",
            NO_COLOR: "1",
            NATIVIUM_KILLS_INSIDE: "1",
          },
          marker: /^\s*Tests\s+4 passed \| 1 skipped \(5\)$/,
        },
      );
    },
    120_000,
  );
});
