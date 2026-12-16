import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";

export const ID = "dev.nativium.pushcheck";
export const ORIGIN = "https://nativium.dev";
export const TEAM = "55PN4MC8Q6";
export const FOLDER =
  process.env.NATIVIUM_PUSH_DIR ?? path.join(homedir(), ".nativium", "push");

export function pushFile(name: string): string {
  return path.join(FOLDER, name);
}
