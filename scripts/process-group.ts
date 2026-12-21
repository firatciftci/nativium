import type { ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import process from "node:process";

function membersOf(group: number): Array<string> {
  const listed = execFileSync("ps", ["-axo", "pgid=,pid=,lstart="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  const members: Array<string> = [];
  for (const line of listed.split("\n")) {
    const [id, ...member] = line.trim().split(/\s+/);
    if (Number(id) === group) members.push(member.join(" "));
  }
  return members;
}

function isRunning({ exitCode, signalCode }: ChildProcess): boolean {
  return exitCode == null && signalCode == null;
}

export function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid == null || !isRunning(child)) return;
  try {
    process.kill(-child.pid, signal);
  } catch {}
}

export function stopGroup(
  child: ChildProcess,
  signal: NodeJS.Signals,
): () => void {
  const { pid } = child;
  if (pid == null || !isRunning(child)) return () => {};
  const before = membersOf(pid);
  signalGroup(child, signal);
  return () => {
    if (isRunning(child)) signalGroup(child, "SIGKILL");
    else if (membersOf(pid).some((member) => before.includes(member)))
      try {
        process.kill(-pid, "SIGKILL");
      } catch {}
  };
}
