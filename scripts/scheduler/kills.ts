import { isPlanted } from "./shared.ts";

const CAP = 1.5;

export type Kill = { exit: number; report: string; isOver: boolean };

export function capOf(memory: number): number {
  return Math.ceil(memory * CAP);
}

function killed(text: string, isOver: boolean): Kill {
  return isPlanted("kill-as-job-exit")
    ? { exit: isOver ? 137 : 75, report: `\n${text}\n`, isOver }
    : {
        exit: 75,
        report: `\nscheduler: infrastructure failure: ${text}\n`,
        isOver,
      };
}

export function cappedKill(
  id: number,
  peak: number,
  memory: number,
  mechanism: string,
): Kill {
  return killed(
    `job ${id} exceeded its memory cap: peak ${peak} MB, cap ${capOf(memory)} MB (${CAP} × budget ${memory} MB), killed by ${mechanism}; its label's next grant is above that peak, so rerun it`,
    true,
  );
}

export function capWarning(
  id: number,
  used: number,
  memory: number,
  slice: string,
): string {
  return `\nscheduler: problem: job ${id} passed its memory cap: ${used} MB, over its ${capOf(memory)} MB cap (${CAP} × budget ${memory} MB); ${slice} holds the host, so it runs on, and its peak raises its label's next grant\n`;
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
}): Kill | null {
  if (!/^Result=oom-kill$/m.test(shown)) return null;
  const bytes = /^MemoryPeak=(\d+)$/m.exec(shown)?.[1];
  const peak = Math.max(
    sampled,
    bytes == null ? 0 : Math.round(Number(bytes) / 1024 / 1024),
  );
  const isPressure =
    journal.includes("systemd-oomd killed") !== isPlanted("swapped-kills");
  if (isPressure)
    return killed(
      `systemd-oomd killed job ${id} on ${host} under host-wide memory pressure, below its cap: peak ${peak} MB of its ${memory} MB budget (cap ${capOf(memory)} MB); the pressure came from the host, so rerun it once the host is quieter`,
      false,
    );
  if (
    slice !== "" &&
    !isPlanted("slice-as-cap") &&
    (peak < capOf(memory) || !isPlanted("slice-job-cap"))
  ) {
    const isOver = peak > memory;
    return killed(
      `the kernel killed job ${id} on ${host} when the jobs there together reached ${slice}'s memory limit: peak ${peak} MB, ${isOver ? "over" : "within"} its ${memory} MB budget (cap ${capOf(memory)} MB); ${isOver ? "its label's next grant is above that peak, so rerun it" : "another job's overshoot filled the slice, so rerun it"}`,
      isOver,
    );
  }
  return cappedKill(id, peak, memory, "the kernel at its unit's MemoryMax");
}
