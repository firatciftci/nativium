import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { isPlanted } from "./plant.ts";

function hasOtherDevice(dir: string, device: number): boolean {
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      if (lstatSync(child).dev !== device || hasOtherDevice(child, device))
        return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function mountsUnder(dir: string): Array<string> {
  let real: string;
  let device: number;
  try {
    real = realpathSync(dir);
    device = lstatSync(real).dev;
  } catch {
    return [];
  }
  if (
    !isPlanted("mount-table-always") &&
    (isPlanted("skip-device-check") || !hasOtherDevice(real, device))
  )
    return [];
  const listed = spawnSync("mount", [], { encoding: "utf8", timeout: 10_000 });
  return [...listed.stdout.matchAll(/ on (.+?) (?:\(|type )/g)]
    .map(([, point = ""]) => point)
    .filter((point) => point.startsWith(`${real}/`))
    .toSorted((left, right) => right.length - left.length);
}
