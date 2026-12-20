import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { INHERITED_PLANT, isPlanted, PLANT_SEEN } from "./scheduler/shared.ts";

export function unseenPlant(plant: string, seen: string): string | null {
  if (seen !== "" || isPlanted("unseen-plant-passes")) return null;
  return `NATIVIUM_SCHEDULER_PLANT=${plant} was set for this run, but no isPlanted call in a process that inherited it saw it: scheduler tests hand their own plant to each process they start, so this control run proved nothing; force the plant in the source (isPlanted("name") to true) instead\n`;
}

export default function setup(): () => void {
  const plant = process.env.NATIVIUM_SCHEDULER_PLANT ?? "";
  if (plant === "" || process.env[PLANT_SEEN] != null) return () => {};
  const dir = mkdtempSync(path.join(os.tmpdir(), "plant-seen-"));
  const file = path.join(dir, "seen");
  writeFileSync(file, "");
  process.env[PLANT_SEEN] = file;
  process.env.NATIVIUM_SCHEDULER_PLANT = `${plant},${INHERITED_PLANT}`;
  return () => {
    const message = unseenPlant(plant, readFileSync(file, "utf8"));
    rmSync(dir, { recursive: true, force: true });
    if (message == null) return;
    process.stdout.write(message);
    process.exitCode = 1;
  };
}
