import { existsSync, statfsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const FULL =
  /\b(?:ENOSPC|EDQUOT)\b|No space left on device|Disk quota exceeded/;
const QUOTED = /'(\/[^']+)'|"(\/[^"]+)"/;

export function isDiskFull(error: unknown): error is NodeJS.ErrnoException {
  return (
    error instanceof Error &&
    FULL.test((error as NodeJS.ErrnoException).code ?? "")
  );
}

export function fullPathIn(output: string): string | null {
  for (const line of output.split("\n")) {
    if (!FULL.test(line)) continue;
    const [, single, double] = QUOTED.exec(line) ?? [];
    return single ?? double ?? process.cwd();
  }
  return null;
}

function freeSpace(file: string): string {
  let at = path.resolve(file);
  while (!existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  const { bavail, bsize } = statfsSync(at);
  return `${((bavail * bsize) / 1024 / 1024).toFixed(1)} MB`;
}

export function diskFullMessage(file: string): string {
  return `infrastructure failure: the disk that holds ${file} is full (${freeSpace(file)} free); free space there, then rerun`;
}
