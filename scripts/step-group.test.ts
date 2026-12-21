import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, expect, it } from "vitest";
import { runGroup, stopGroup } from "./step-group.ts";

const saved = process.env.NATIVIUM_SCHEDULER_PLANT;
const started: Array<ChildProcess> = [];

afterEach(() => {
  if (saved == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
  else process.env.NATIVIUM_SCHEDULER_PLANT = saved;
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function didEnd(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 200 && isAlive(pid); tries++) await sleep(50);
  return !isAlive(pid);
}

function group(command: string, args: Array<string>): ChildProcess {
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  started.push(child);
  return child;
}

it("ends a step with its command's exit code and all its output, and kills what the command left in its group", async () => {
  const { output, ...rest } = await runGroup(
    "sh",
    ["-c", "sleep 60 >/dev/null 2>&1 & echo left $!; echo err >&2; exit 3"],
    30_000,
  );
  expect(rest).toEqual({ code: 3, signal: null, isOverdue: false });
  expect(output).toContain("err\n");
  const left = Number(/^left (\d+)$/m.exec(output)?.[1]);
  expect(left).toBeGreaterThan(0);
  expect(await didEnd(left)).toBe(true);
}, 60_000);

it("reads the last of a large output, since the command's code is reported beside it and not in it", async () => {
  const { code, output } = await runGroup(
    process.execPath,
    ["-e", 'process.stdout.write("x".repeat(3_000_000) + "end")'],
    30_000,
  );
  expect(code).toBe(0);
  expect(output).toHaveLength(3_000_003);
  expect(output.endsWith("end")).toBe(true);
}, 60_000);

it("reports a command killed by a signal as 128 plus the signal, as killedBy reads it", async () => {
  expect(await runGroup("sh", ["-c", "kill -9 $$"], 30_000)).toMatchObject({
    code: 137,
    signal: null,
    isOverdue: false,
  });
}, 60_000);

it("kills an overdue step's whole group", async () => {
  const { output, ...rest } = await runGroup(
    "sh",
    ["-c", "sleep 60 & echo left $!; wait"],
    2000,
  );
  expect(rest).toEqual({ code: 1, signal: "SIGKILL", isOverdue: true });
  expect(await didEnd(Number(/^left (\d+)$/m.exec(output)?.[1]))).toBe(true);
}, 60_000);

it("ends an overdue step even when a process that left its group still holds its output", async () => {
  const before = performance.now();
  const { isOverdue } = await runGroup(
    process.execPath,
    [
      "-e",
      'require("node:child_process").spawn("sleep", ["25"], { detached: true, stdio: "inherit" }).unref()',
    ],
    2000,
  );
  expect(isOverdue).toBe(true);
  expect(performance.now() - before).toBeLessThan(20_000);
}, 60_000);

it("sends no signal to a step's group once the step has ended and its number belongs to a new group, and the control recycle-pid kills that group", async () => {
  const ended = group("true", []);
  await once(ended, "exit");
  const stranger = group("sleep", ["60"]);
  const recycled = (pid: number, signal: NodeJS.Signals): void => {
    expect(pid).toBe(-(ended.pid ?? 0));
    process.kill(-(stranger.pid ?? 0), signal);
  };
  stopGroup(ended, recycled);
  await sleep(200);
  expect(stranger.signalCode).toBeNull();
  process.env.NATIVIUM_SCHEDULER_PLANT = "recycle-pid";
  const killed = once(stranger, "exit");
  stopGroup(ended, recycled);
  await killed;
  expect(stranger.signalCode).toBe("SIGKILL");
}, 60_000);
