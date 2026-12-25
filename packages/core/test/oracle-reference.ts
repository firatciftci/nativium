import { appendFileSync } from "node:fs";
import process from "node:process";
import type { WptResult } from "./wasm-wpt.ts";

export function isPlanted(name: string): boolean {
  const plants = new Set(
    (process.env.NATIVIUM_SCHEDULER_PLANT ?? "").split(","),
  );
  const isOn = plants.has(name);
  const seen = process.env.NATIVIUM_SCHEDULER_PLANT_SEEN;
  if (isOn && seen != null && plants.has("inherited-control-run"))
    appendFileSync(seen, `${name}\n`);
  return isOn;
}

export async function completeReference<T>(
  first: T,
  rerun: () => Promise<T>,
  incomplete: (result: T) => string | null,
): Promise<T> {
  const why = incomplete(first);
  if (why == null || isPlanted("no-reference-rerun")) return first;
  console.warn(`Chromium reference incomplete (${why}), reran once`);
  const second = await rerun();
  const again = incomplete(second);
  if (again != null)
    throw new Error(
      `oracle failure: Chromium's reference run was incomplete twice (${why}, then ${again}), so the engine's completed run has nothing to compare against`,
    );
  return second;
}

export function wptIncomplete(result: WptResult): string | null {
  return result.status === "timeout" ? "harness timeout" : null;
}

export function referenceLimit(attempt: number): number | undefined {
  const isFirstTimedOut =
    attempt === 1 &&
    (isPlanted("reference-timeout-first") ||
      isPlanted("ours-and-reference-timeout"));
  return isFirstTimedOut || isPlanted("reference-timeout-always")
    ? 1
    : undefined;
}

export function oursLimit(): number | undefined {
  return isPlanted("ours-and-reference-timeout") ? 1 : undefined;
}

export function referenceBytes(
  bytes: Array<number>,
  attempt: number,
): Array<number> {
  return attempt === 1 && isPlanted("reference-truncated-first")
    ? bytes.slice(0, 200)
    : bytes;
}
