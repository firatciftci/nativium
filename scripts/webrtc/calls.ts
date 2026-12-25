import { infra } from "#scripts/device-health";
import { InfraError } from "#scripts/infra";

export type Check = { name: string; isPassing: boolean; stopped?: string };

export type Camera = {
  state: string;
  size?: Array<number>;
  shades?: number;
  labels?: Array<string>;
};

export function isOpenCamera({
  state,
  size = [],
  shades = 0,
  labels = [],
}: Camera): boolean {
  return (
    state === "granted" &&
    (size[0] ?? 0) > 0 &&
    shades > 1 &&
    labels.length > 0 &&
    labels.every((label) => label !== "" && !label.startsWith("fake_device"))
  );
}

export async function check(
  name: string,
  doesMatch: () => Promise<boolean>,
): Promise<Check> {
  try {
    return { name, isPassing: await doesMatch() };
  } catch (error) {
    if (error instanceof InfraError) throw error;
    const stopped = error instanceof Error ? error.message : String(error);
    return { name, isPassing: false, stopped };
  }
}

export function failures(checks: Array<Check>): Array<string> {
  return checks
    .filter(({ isPassing }) => !isPassing)
    .map(({ name, stopped }) =>
      stopped == null ? `${name} differs` : `${name} stopped: ${stopped}`,
    );
}

const IN_APP = new Set(["loopback", "stats", "dtmf", "transports"]);

export function verdict(
  checks: Array<Check>,
  ended: string,
  judge: (lines: Array<string>) => Array<string>,
): {
  lines: Array<string>;
  counted: Array<string>;
  label: string;
  isPassing: boolean;
} {
  const failed = failures(checks);
  const isConnected = checks.some(
    ({ name, isPassing }) => isPassing && IN_APP.has(name),
  );
  const counted = [
    ...judge(failed),
    ...(isConnected ? [] : ["no connection between two in-app peers worked"]),
    ...(ended === "" ? [] : [`ended early: ${ended}`]),
  ];
  const names = checks
    .filter(({ isPassing }) => !isPassing)
    .map(({ name }) => name);
  const matched = `calls ${checks.length - names.length}/${checks.length}`;
  return {
    lines: [...new Set([...failed, ...counted])],
    counted,
    label:
      names.length === 0
        ? matched
        : `${matched}, not matched: ${names.join(", ")}`,
    isPassing: counted.length === 0 && checks.length > 0,
  };
}

export function isPlantSeen(echoed: unknown): boolean {
  return JSON.stringify([echoed]).includes(":planted");
}

export function bundlesOf(
  build: (limit: number, plant: string) => string,
  plant: string,
): { chromium: string; device: string } {
  const chromium = build(50_000, "");
  return { chromium, device: plant === "" ? chromium : build(10_000, plant) };
}

export function countedChange(
  changed: Array<[string, string]>,
  counted: Array<string>,
): string | undefined {
  return changed.find(([name]) => counted.includes(`${name} differs`))?.[1];
}

export class DriveTimeout extends Error {}

export function driveError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  return !(error instanceof InfraError) && message.startsWith("the dev server ")
    ? infra(message)
    : error;
}

export async function unlessGone<Result>(
  run: () => Promise<Result>,
  answers: () => Promise<void>,
  hung: Result,
): Promise<{ result: Result; failure: string | null }> {
  try {
    return { result: await run(), failure: null };
  } catch (error) {
    if (error instanceof InfraError) throw error;
    await answers();
    const message = error instanceof Error ? error.message : String(error);
    return {
      result: hung,
      failure:
        error instanceof DriveTimeout ? null : `the drive failed: ${message}`,
    };
  }
}
