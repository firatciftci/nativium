import type { SpawnSyncOptions } from "node:child_process";
import { spawnSync } from "node:child_process";
import { isPlanted } from "./scheduler/plant.ts";

export type Probed = { exit: number | null; output: string };

function hasLine(output: string, marker: string | RegExp): boolean {
  return output
    .split("\n")
    .some((line) =>
      typeof marker === "string" ? line === marker : marker.test(line),
    );
}

export function ranTo(
  result: Probed,
  marker: string | RegExp,
  exit: number | null = 0,
): void {
  const problems: Array<string> = [];
  if (result.exit !== exit)
    problems.push(`exited ${String(result.exit)}, not ${String(exit)}`);
  if (!isPlanted("no-marker-check") && !hasLine(result.output, marker))
    problems.push(`printed no line ${String(marker)}`);
  if (problems.length > 0)
    throw new Error(
      `the probe ${problems.join(" and ")}, so it never reached what it measures:\n${result.output}`,
    );
}

export function runProbe(
  command: string,
  args: Array<string>,
  {
    marker,
    exit = 0,
    ...options
  }: SpawnSyncOptions & { marker: string | RegExp; exit?: number | null },
): Probed {
  const spawned = spawnSync(command, args, { ...options, encoding: "utf8" });
  const result = {
    exit: spawned.status,
    output:
      spawned.error == null
        ? `${spawned.stdout}${spawned.stderr}`
        : String(spawned.error),
  };
  ranTo(result, marker, exit);
  return result;
}
