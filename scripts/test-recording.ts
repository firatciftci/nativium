import { realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isPlanted } from "./scheduler/plant.ts";

export const SHARED_STORE = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "test-results",
);

function resolved(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return path.resolve(folder);
  }
}

function canWrite(directory: string): boolean {
  const probe = path.join(directory, `.sandbox-probe-${process.pid}`);
  try {
    writeFileSync(probe, "", { flag: "wx" });
  } catch {
    return false;
  }
  rmSync(probe, { force: true });
  return true;
}

export function recordingRefusal(
  environment: NodeJS.ProcessEnv,
  outside: string,
): string | null {
  if (isPlanted("refuse-always"))
    return "the plant refuse-always refuses every record";
  const named = environment.NATIVIUM_TEST_STORE;
  const isOwnStore =
    named != null &&
    (isPlanted("shared-store-by-name") ||
      resolved(named) !== resolved(SHARED_STORE));
  if (
    !isOwnStore &&
    environment.NATIVIUM_JOB_ENV == null &&
    !isPlanted("record-outside-job")
  )
    return "this run is not inside a scheduler job, and only scheduler jobs write the shared store";
  const planted = Object.entries(environment)
    .filter(
      ([name, value]) =>
        name.includes("PLANT") && value != null && value !== "",
    )
    .map(([name]) => name);
  if (!isPlanted("record-planted") && planted.length > 0)
    return `${planted.join(" and ")} is set, so this run may be a control`;
  if (!isPlanted("record-unsandboxed") && canWrite(outside))
    return `this run can write ${outside}, so it isn't sandboxed`;
  return null;
}

export function silentRecording({
  isJob,
  passes,
  recordable,
  recorded,
  refusal,
  unhandled,
}: {
  isJob: boolean;
  passes: number;
  recordable: number;
  recorded: number;
  refusal: string | null;
  unhandled: number;
}): string | null {
  if (passes === 0 || !isJob || recorded > 0) return null;
  if (refusal != null && recordable > 0) return refusal;
  if (unhandled > 0)
    return `vitest reported ${unhandled} unhandled errors, so it trusted none of ${passes} passing files`;
  if (recordable > 0)
    return `the store took none of ${recordable} records with complete keys`;
  return null;
}
