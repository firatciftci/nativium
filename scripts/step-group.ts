import type { ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { isPlanted } from "./scheduler/plant.ts";

const HOLD = `"$@" </dev/null 3>&-; echo $? >&3; exec >&- 2>&- 3>&-; read -r held`;
const DRAIN = 5000;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const held = new Set<ChildProcess>();

export function stopGroup(
  holder: ChildProcess,
  kill: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) => {
    process.kill(pid, signal);
  },
): void {
  const { pid, exitCode, signalCode } = holder;
  if (pid == null) return;
  const isHeld = exitCode == null && signalCode == null;
  if (!isHeld && !isPlanted("recycle-pid")) return;
  try {
    kill(-pid, "SIGKILL");
  } catch {}
}

function stopAll(received: NodeJS.Signals): void {
  for (const holder of held) stopGroup(holder);
  for (const signal of SIGNALS) process.off(signal, stopAll);
  process.kill(process.pid, received);
}

function hold(holder: ChildProcess): void {
  if (held.size === 0)
    for (const signal of SIGNALS) process.on(signal, stopAll);
  held.add(holder);
}

function release(holder: ChildProcess): void {
  held.delete(holder);
  if (held.size === 0)
    for (const signal of SIGNALS) process.off(signal, stopAll);
}

export async function runGroup(
  command: string,
  args: Array<string>,
  limit: number,
): Promise<{
  code: number;
  signal: string | null;
  output: string;
  isOverdue: boolean;
}> {
  const holder = spawn("sh", ["-c", HOLD, "sh", command, ...args], {
    stdio: ["pipe", "pipe", "pipe", "pipe"],
    detached: true,
  });
  hold(holder);
  const exited = once(holder, "exit");
  const { stdout, stderr } = holder;
  const report = holder.stdio[3];
  if (report == null) throw new Error("the step's holder has no report pipe");
  const streams = [stdout, stderr, report];
  const chunks: Array<Buffer> = [];
  let status = "";
  for (const stream of [stdout, stderr])
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
  report.on("data", (chunk: Buffer) => {
    status += chunk.toString("utf8");
  });
  const timing = { isOverdue: false };
  const timer = setTimeout(() => {
    timing.isOverdue = true;
    stopGroup(holder);
  }, limit);
  const drain = setTimeout(() => {
    for (const stream of streams) stream.destroy();
  }, limit + DRAIN);
  try {
    await Promise.all(streams.map(async (stream) => once(stream, "close")));
    stopGroup(holder);
    await exited;
  } finally {
    clearTimeout(timer);
    clearTimeout(drain);
    release(holder);
  }
  return {
    code: status === "" ? 1 : Number(status),
    signal: status === "" ? holder.signalCode : null,
    output: Buffer.concat(chunks).toString("utf8"),
    isOverdue: timing.isOverdue,
  };
}
