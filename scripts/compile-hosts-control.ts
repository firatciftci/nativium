import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { COMPILED } from "./coverage.ts";

const repo = path.resolve(import.meta.dirname, "..");

const PLANTS = {
  ios: {
    files: ["hosts/ios/Sources/**/*.swift", "apps/native/ios/*.swift"],
    fault: '\nlet plantedFault: Int = "planted fault"\n',
  },
  android: {
    files: ["hosts/android/src/**/*.kt", "apps/native/android/**/*.kt"],
    fault: '\nval plantedFault: Int = "planted fault"\n',
  },
};

type Platform = keyof typeof PLANTS;

function plantedFile(files: string): string {
  const file = execFileSync("git", ["ls-files", "--", files], {
    cwd: repo,
    encoding: "utf8",
  })
    .split("\n")
    .find((name) => name !== "");
  if (file == null || COMPILED.every((glob) => !path.matchesGlob(file, glob)))
    throw new Error(
      `no source matches both ${files} and COMPILED in scripts/coverage.ts`,
    );
  return file;
}

function plant(platform: Platform, file: string): string | undefined {
  const full = path.join(repo, file);
  const original = readFileSync(full, "utf8");
  writeFileSync(full, `${original}${PLANTS[platform].fault}`);
  try {
    const { status, stderr } = spawnSync(
      process.execPath,
      ["scripts/compile-hosts.ts", platform],
      { cwd: repo, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
    );
    if (status === 0)
      return `compile-hosts ${platform} passed with a planted compile error in ${file}`;
    if (
      stderr
        .split("\n")
        .every(
          (line) => !line.includes(`${file}:`) || !line.includes(": error: "),
        )
    )
      return `compile-hosts ${platform} failed on a planted compile error in ${file}, but its output doesn't give the error's file and line`;
    return undefined;
  } finally {
    writeFileSync(full, original);
  }
}

if (import.meta.main) {
  const plants = (["ios", "android"] as const).flatMap((platform) =>
    PLANTS[platform].files.map((files) => ({
      platform,
      file: plantedFile(files),
    })),
  );
  const problems = plants.flatMap(
    ({ platform, file }) => plant(platform, file) ?? [],
  );
  for (const problem of problems) process.stdout.write(`${problem}\n`);
  process.stdout.write(
    problems.length === 0
      ? `compile-hosts control: a planted compile error in ${plants.map(({ file }) => file).join(", in ")} turned compile-hosts red each time, with its file and line\n`
      : `compile-hosts control: ${problems.length} problems\n`,
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
