import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");

export function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function median(numbers: Array<number>): number {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function medians(rows: Array<Map<string, number>>): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of rows) {
    for (const name of row.keys()) {
      if (result.has(name)) continue;
      const numbers: Array<number> = [];
      for (const each of rows) {
        const value = each.get(name);
        if (value != null) numbers.push(value);
      }
      result.set(name, median(numbers));
    }
  }
  return result;
}

export function enterApp(folder: string | undefined): void {
  if (folder != null) process.chdir(path.join(root, folder));
}

export function applicationId(): string {
  const gradle = readFileSync(
    path.resolve(".nativium/android/app/build.gradle.kts"),
    "utf8",
  );
  const name = /applicationId = "([^"]+)"/.exec(gradle)?.[1];
  if (name == null)
    throw new Error("the Android project names no applicationId");
  return name;
}

export function buildApp(
  platform: "ios" | "android",
  flags: Array<string> = [],
): string {
  execFileSync(
    process.execPath,
    [
      path.join(root, "scripts/heavy.ts"),
      "--mem=4000",
      process.execPath,
      path.join(root, "packages/cli/src/cli.ts"),
      "build",
      platform,
      ...(platform === "ios" ? ["--simulator"] : []),
      ...flags,
    ],
    { stdio: "inherit" },
  );
  const [folder, extension] =
    platform === "ios"
      ? [path.resolve("dist/ios/simulator"), ".app"]
      : [path.resolve("dist/android"), ".apk"];
  const name = readdirSync(folder).find((entry) => entry.endsWith(extension));
  if (name == null) throw new Error(`no ${extension} in ${folder}`);
  return path.join(folder, name);
}

export function runOnDevice(
  device: string,
  script: string,
  args: Array<string>,
): void {
  execFileSync(
    process.execPath,
    [
      "scripts/heavy.ts",
      `--device=${device}`,
      "node",
      path.relative(root, script),
      ...args,
      "--here",
      `--folder=${path.relative(root, process.cwd())}`,
    ],
    { stdio: "inherit", cwd: root },
  );
}
