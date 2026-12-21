import type * as ChildProcesses from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { stopApp } from "./a11y-apps.ts";
import { stopRunner } from "./a11y-snapshot.ts";
import { runSuite } from "./device-run.ts";
import { SUITES } from "./device-suites.ts";
import { stopGroup } from "./process-group.ts";

const spawned = vi.hoisted(() => [] as Array<ChildProcess>);
const listings = vi.hoisted(() => [] as Array<string>);
vi.mock("node:child_process", async (load) => {
  const real = await load<typeof ChildProcesses>();
  return {
    ...real,
    execFileSync: (...args: Parameters<typeof real.execFileSync>) =>
      (args[0] === "ps" ? listings.shift() : undefined) ??
      real.execFileSync(...args),
    spawn: (...args: Parameters<typeof real.spawn>) => {
      const child = real.spawn(...args);
      spawned.push(child);
      return child;
    },
  };
});
const { spawn } = await import("node:child_process");

vi.setConfig({ testTimeout: 120_000 });
const IDLE = "setInterval(() => {}, 1000)";
const MINUTES = SUITES.selection?.minutes ?? 0;
const folder = mkdtempSync(path.join(os.tmpdir(), "process-group-"));
const bystander = spawn(process.execPath, ["-e", IDLE], {
  detached: true,
  stdio: "ignore",
});

beforeEach(() => {
  spawned.length = 0;
  vi.stubEnv("SN_SIMULATOR_UDID", "U1");
  for (const stream of [process.stdout, process.stderr])
    vi.spyOn(stream, "write").mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(() => {
  bystander.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
});

async function exited(child: ChildProcess | undefined): Promise<ChildProcess> {
  if (child == null) throw new Error("no child was spawned");
  while (child.exitCode == null && child.signalCode == null) await delay(20);
  return child;
}

function recycle(child: ChildProcess): void {
  Object.defineProperty(child, "pid", { value: bystander.pid });
}

async function isBystanderAlive(): Promise<boolean> {
  await delay(300);
  return bystander.exitCode == null && bystander.signalCode == null;
}

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function suite(body: string): ReturnType<typeof runSuite> {
  const script = path.join(folder, "suite.mjs");
  writeFileSync(script, body);
  return runSuite("selection", [], false, script);
}

const HOLDER = path.join(folder, "holder");

function leavesAHolder(ms: number): string {
  return `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, ${ms})"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
writeFileSync(${JSON.stringify(HOLDER)}, String(holder.pid));
holder.unref();`;
}

it("stopApp stops a running server's group", async () => {
  const server = spawn(process.execPath, ["-e", IDLE], { detached: true });
  stopApp(server);
  const { signalCode } = await exited(server);
  expect(signalCode).toBe("SIGTERM");
});

it("stopApp sends nothing to a new group that took an exited server's id", async () => {
  const server = spawn(process.execPath, ["-e", ""], { detached: true });
  recycle(await exited(server));
  stopApp(server);
  expect(await isBystanderAlive()).toBe(true);
});

it("stopRunner stops a running xcodebuild, and sends nothing to a new process that took the id of one a signal ended", async () => {
  const server = { finish: async () => {} };
  const running = spawn(process.execPath, ["-e", IDLE]);
  await stopRunner(running, server, 100);
  const { signalCode } = await exited(running);
  expect(signalCode).toBe("SIGTERM");
  const ended = spawn(process.execPath, ["-e", IDLE]);
  ended.once("exit", () => recycle(ended));
  const stopped = stopRunner(ended, server);
  ended.kill("SIGKILL");
  await stopped;
  expect(await isBystanderAlive()).toBe(true);
});

it("a signal to device-run sends nothing to a new group that took an exited suite's id, and leaves no handler behind", async () => {
  const before = process.listeners("SIGTERM");
  const run = suite(leavesAHolder(4000));
  recycle(await exited(spawned[0]));
  const added = process
    .listeners("SIGTERM")
    .filter((listener) => !before.includes(listener));
  expect(added).toHaveLength(1);
  for (const listener of added) listener("SIGTERM");
  expect(await isBystanderAlive()).toBe(true);
  await run;
  expect(process.listeners("SIGTERM")).toEqual(before);
});

it("a suite over its limit is stopped, and nothing is sent to a new group that took its id in the 30 s before the forced stop", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const run = suite(IDLE);
  vi.advanceTimersByTime(MINUTES * 60_000 + 1);
  recycle(await exited(spawned[0]));
  await run;
  vi.advanceTimersByTime(60_000);
  expect(await isBystanderAlive()).toBe(true);
  expect(await run).toMatchObject({
    result: "infra",
    reason: `selection ran over ${MINUTES} minutes and was stopped`,
  });
});

it("a suite that exited but left its output held ends at its limit, and nothing is sent to a new group that took its id", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const run = suite(leavesAHolder(20_000));
  recycle(await exited(spawned[0]));
  vi.advanceTimersByTime(MINUTES * 60_000 + 1);
  vi.advanceTimersByTime(60_000);
  expect(await isBystanderAlive()).toBe(true);
  await run;
  const holder = Number(readFileSync(HOLDER, "utf8"));
  await delay(300);
  expect(isAlive(holder)).toBe(true);
  process.kill(holder, "SIGKILL");
});

it("a stopped suite's child that ignores SIGTERM is killed once the suite has gone, whether or not it holds the output", async () => {
  for (const stdio of ["inherit", "ignore"]) {
    spawned.length = 0;
    const pidFile = path.join(folder, `stubborn-${stdio}`);
    const stubborn = `process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${IDLE}`;
    const before = process.listeners("SIGTERM");
    const run = suite(
      `import { spawn } from "node:child_process"; spawn(process.execPath, ["-e", ${JSON.stringify(stubborn)}], { stdio: "${stdio}" }); ${IDLE}`,
    );
    while (!existsSync(pidFile) || readFileSync(pidFile, "utf8") === "")
      await delay(20);
    const pid = Number(readFileSync(pidFile, "utf8"));
    for (const listener of process.listeners("SIGTERM"))
      if (!before.includes(listener)) listener("SIGTERM");
    await run;
    await expect.poll(() => isAlive(pid), { timeout: 4000 }).toBe(false);
  }
});

it("the forced stop sends nothing to a new group that took the stopped group's id after its members ended", async () => {
  const child = spawn(process.execPath, ["-e", ""], { detached: true });
  const ended = await exited(child);
  recycle(ended);
  listings.push(`${bystander.pid} 1 Mon Jan  5 00:00:00 2026\n`);
  Object.assign(ended, { exitCode: null });
  const force = stopGroup(ended, "SIGCONT");
  Object.assign(ended, { exitCode: 0 });
  force();
  expect(await isBystanderAlive()).toBe(true);
});
