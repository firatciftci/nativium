import os from "node:os";
import { stripVTControlCharacters } from "node:util";
import { diskFullMessage, fullPathIn } from "./disk-full.ts";

export const INFRA = 75;

const TEST_FAILURES = [
  /^\s*(?:FAIL|×)\s/mu,
  /^test result: FAILED/mu,
  /^test \S+ \.\.\. FAILED$/mu,
];

export function killedBy(code: number, signal: string | null): string | null {
  if (signal != null) return signal;
  if (code <= 128) return null;
  for (const [name, number] of Object.entries(os.constants.signals))
    if (number === code - 128) return name;
  return null;
}

export function infrastructureOf({
  name,
  code,
  signal,
  output,
}: {
  name: string;
  code: number;
  signal: string | null;
  output: string;
}): string | null {
  const killer = killedBy(code, signal);
  const plain = stripVTControlCharacters(output);
  if (killer != null && TEST_FAILURES.every((pattern) => !pattern.test(plain)))
    return `infrastructure failure: ${name} was killed by ${killer} before its runner reported a test failure`;
  if (code === INFRA)
    return (
      output.match(/infrastructure failure: .*/g)?.at(-1) ??
      `infrastructure failure: ${name} exited ${INFRA}`
    );
  const full = name === "vitest" ? null : fullPathIn(output);
  return full == null ? null : diskFullMessage(full);
}
