import { isDeepStrictEqual } from "node:util";

export type Rect = { x: number; y: number; width: number; height: number };

export function plantIn(
  counted: Array<string>,
  text: string,
): string | undefined {
  return counted.find((line) => line.includes(text))?.trim();
}

export function plantsMissed(
  plants: Record<string, string | undefined>,
): Array<string> {
  return Object.entries(plants)
    .filter(([, seen]) => seen == null)
    .map(([name]) => name);
}

export function isScaled(
  native: number,
  browser: number,
  scale: number,
): boolean {
  return browser > 0 && Math.abs(native / browser / scale - 1) < 0.02;
}

export function isEarlyStart(
  mine: Array<Rect>,
  theirs: Array<Rect>,
  least: number,
): boolean {
  const [ours, wanted] = [mine[0], theirs[0]];
  if (ours == null || wanted == null) return false;
  const end = ours.x + ours.width - wanted.x - wanted.width;
  return wanted.x - ours.x >= least && Math.abs(end) <= 2;
}

export function isWrapped(actual: unknown, expected: unknown): boolean {
  return isDeepStrictEqual(actual, { planted: expected });
}

export function isUncounted(line: string): boolean {
  return line.includes('(".count")') && line.endsWith(": wanted 1, got 0");
}

export function isHangCounted(
  status: unknown,
  counted: Array<string>,
): boolean {
  return (
    status === "timeout" &&
    counted.some((line) => line.startsWith("harness: timeout, "))
  );
}
