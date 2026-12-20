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
  slice = "",
}: {
  id: number;
  host: string;
  shown: string;
  journal: string;
  peak: number;
  memory: number;
  slice?: string;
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
  if (slice !== "" && peak < capOf(memory) && !isPlanted("slice-as-cap")) {
    const isOver = peak > memory;
    return {
      exit: isOver ? 137 : 75,
      report: `\n${isOver ? "" : "infrastructure failure: "}the kernel killed job ${id} on ${host} when the jobs there together reached ${slice}'s memory limit: peak ${peak} MB, ${isOver ? "over" : "within"} its ${memory} MB budget (cap ${capOf(memory)} MB); ${isOver ? "keep the job within its budget, or ask for more with --mem" : "another job's overshoot filled the slice, so rerun it"}\n`,
    };
  }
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
