import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export const WEBAUDIO_WPT_ROOT =
  process.env.SN_WEBAUDIO_WPT ??
  path.join(os.homedir(), ".cache/nativium/wpt-src/wpt-webaudio");
export const WEBAUDIO_WPT_FOLDERS = ["webaudio", "resources", "common"];
export const WEBAUDIO_ORACLE_UNSTABLE: ReadonlySet<string> = new Set([
  "currentTime vs currentFrames in Audio Worklet global scope",
]);
export const WEBAUDIO_SUBSET: Array<string> = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures/webaudio-wpt-subset.json"),
    "utf8",
  ),
) as Array<string>;

export function hasWebAudioWpt(): boolean {
  return existsSync(path.join(WEBAUDIO_WPT_ROOT, "webaudio"));
}

export function webaudioCases(): Array<string> {
  const names: Array<string> = [];
  const folder = path.join(WEBAUDIO_WPT_ROOT, "webaudio", "the-audio-api");
  const entries = readdirSync(folder, { recursive: true });
  for (const entry of entries) {
    const name = String(entry);
    if (name.endsWith(".html") && !name.includes("crashtests"))
      names.push(`webaudio/the-audio-api/${name}`);
  }
  return names.toSorted((first, second) => first.localeCompare(second));
}
