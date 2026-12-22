import { createHash } from "node:crypto";
import type { Class } from "./ledger.ts";
import { isPlanted } from "./shared.ts";

export type Tier = { weight: number; nice: number };

export type JobSetup = {
  tmp: string;
  tmpMode: number;
  supervisor: string;
  slice: string;
  sliceMemory: number;
  swap: number;
  killMode: string;
  stopGrace: number;
  cap: number;
  tiers: Record<Class, Tier>;
  head: Array<string>;
  nodeCheck: string;
  launcher: string;
  jobLauncher: string;
  hash: string;
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map((item: unknown) => canonical(item));
  if (value == null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([key, inner]) => [key, canonical(inner)]),
  );
}

export function setupPrint({ sliceMemory: _, ...setup }: JobSetup): string {
  if (isPlanted("job-env-fixed")) return "0".repeat(16);
  return createHash("sha256")
    .update(JSON.stringify(canonical(setup)))
    .digest("hex")
    .slice(0, 16);
}
