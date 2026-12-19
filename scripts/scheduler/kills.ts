import { isPlanted } from "./shared.ts";

const CAP = 1.5;

export function capOf(memory: number): number {
  return Math.ceil(memory * CAP);
}

export function cappedReport(
  id: number,
  peak: number,
  memory: number,
  mechanism: string,
): string {
  return `\njob ${id} exceeded its memory cap: peak ${peak} MB, cap ${capOf(memory)} MB (${CAP} × budget ${memory} MB), killed by ${mechanism}\n`;
}

export function classifyKill({
  id,
  host,
  shown,
  journal,
  peak: sampled,
  memory,
}: {
  id: number;
  host: string;
  shown: string;
  journal: string;
  peak: number;
  memory: number;
}): { exit: number; report: string } | null {
  if (!/^Result=oom-kill$/m.test(shown)) return null;
  const bytes = /^MemoryPeak=(\d+)$/m.exec(shown)?.[1];
  const peak = Math.max(
    sampled,
    bytes == null ? 0 : Math.round(Number(bytes) / 1024 / 1024),
  );
  const isPressure =
    journal.includes("systemd-oomd killed") !== isPlanted("swapped-kills");
  if (isPressure)
    return {
      exit: 75,
      report: `\ninfrastructure failure: systemd-oomd killed job ${id} on ${host} under host-wide memory pressure, below its cap: peak ${peak} MB of its ${memory} MB budget (cap ${capOf(memory)} MB); the pressure came from the host, so rerun it once the host is quieter\n`,
    };
  return {
    exit: 137,
    report: cappedReport(
      id,
      peak,
      memory,
      "the kernel at its unit's MemoryMax",
    ),
  };
}
