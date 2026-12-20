import { appendFileSync } from "node:fs";
import process from "node:process";

export const INHERITED_PLANT = "inherited-control-run";
export const PLANT_SEEN = "NATIVIUM_SCHEDULER_PLANT_SEEN";

export function isPlanted(name: string): boolean {
  const plants = new Set(
    (process.env.NATIVIUM_SCHEDULER_PLANT ?? "").split(","),
  );
  const isOn = plants.has(name);
  const seen = process.env[PLANT_SEEN];
  if (isOn && seen != null && plants.has(INHERITED_PLANT))
    appendFileSync(seen, `${name}\n`);
  return isOn;
}
