import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { DEVICE_SYMBOLS, pruneHermes } from "./hermes.ts";

const NOW = Date.UTC(2026, 11, 13);
const HOUR = 60 * 60 * 1000;

function key(n: number): string {
  return `260318099.0.9-${String(n).padStart(12, "0")}`;
}

function sorted(names: Array<string>): Array<string> {
  return names.toSorted((a, b) => a.localeCompare(b));
}

function build(
  directory: string,
  key: string,
  hoursAgo: number,
  isDone = true,
): void {
  const folder = path.join(directory, key);
  mkdirSync(folder, { recursive: true });
  const time = new Date(NOW - hoursAgo * HOUR);
  if (isDone) {
    writeFileSync(path.join(folder, "DONE"), `${key}\n`);
    utimesSync(path.join(folder, "DONE"), time, time);
  }
  utimesSync(folder, time, time);
}

it("keeps the Hermes builds in use and the newest few, and removes the rest", () => {
  const cache = mkdtempSync(path.join(os.tmpdir(), "nativium-hermes-"));
  for (const n of [1, 2, 3, 4, 5, 6]) build(cache, key(n), n);
  build(cache, key(7), 100);
  build(cache, key(8), 2, false);
  build(cache, key(9), 48, false);
  for (const name of ["src", "build", "dev"]) mkdirSync(path.join(cache, name));
  const removed = pruneHermes(cache, new Set([key(7)]), 3, NOW);
  expect(removed).toEqual([key(4), key(5), key(6), key(9)]);
  expect(sorted(readdirSync(cache))).toEqual(
    sorted([key(1), key(2), key(3), key(7), key(8), "build", "dev", "src"]),
  );
});

it("drops the device symbols of kept Hermes builds that no worktree uses", () => {
  const cache = mkdtempSync(path.join(os.tmpdir(), "nativium-hermes-"));
  for (const n of [1, 2]) {
    build(cache, key(n), n);
    mkdirSync(path.join(cache, key(n), DEVICE_SYMBOLS), { recursive: true });
  }
  pruneHermes(cache, new Set([key(1)]), 3, NOW);
  expect(existsSync(path.join(cache, key(1), DEVICE_SYMBOLS))).toBe(true);
  expect(existsSync(path.join(cache, key(2), DEVICE_SYMBOLS))).toBe(false);
  expect(existsSync(path.join(cache, key(2), "DONE"))).toBe(true);
});

it("refuses an unknown command instead of building", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "hermes.ts"), "key"],
    { encoding: "utf8", timeout: 30_000 },
  );
  expect(status).not.toBe(0);
  expect(stderr).toContain("unknown command key");
});
