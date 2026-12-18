import path from "node:path";
import { expect } from "vitest";

export function shardOf(parts: number): (index: number) => boolean {
  const file = path.basename(expect.getState().testPath ?? "");
  const part = Number(/\.(\d+)\.test\.ts$/.exec(file)?.[1] ?? 0);
  return (index) => index % parts === part;
}
