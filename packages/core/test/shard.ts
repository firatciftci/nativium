import path from "node:path";
import { expect, it } from "vitest";

export function shardOf(parts: number): (index: number) => boolean {
  const file = path.basename(expect.getState().testPath ?? "");
  const part = Number(/\.(\d+)\.test\.ts$/.exec(file)?.[1] ?? 0);
  return (index) => index % parts === part;
}

export function shardedIt(
  parts: number,
): (name: string, body: () => unknown, timeout?: number) => void {
  const isMine = shardOf(parts);
  let index = 0;
  return (name, body, timeout) => {
    if (isMine(index)) it(name, body, timeout);
    index += 1;
  };
}
