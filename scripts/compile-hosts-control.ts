import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { COMPILED } from "./coverage.ts";

const repo = path.resolve(import.meta.dirname, "..");

const PLANTS = {
  ios: {
    files: "hosts/ios/Sources/**/*.swift",
    fault: '\nlet plantedFault: Int = "planted fault"\n',
  },
  android: {
    files: "hosts/android/src/**/*.kt",
    fault: '\nval plantedFault: Int = "planted fault"\n',
  },
};

export function plantedFile(platform: keyof typeof PLANTS): string {
  const file = execFileSync("git", ["ls-files", "--", PLANTS[platform].files], {
    cwd: repo,
    encoding: "utf8",
  })
    .split("\n")
    .find((name) => name !== "");
  if (file == null || COMPILED.every((glob) => !path.matchesGlob(file, glob)))
    throw new Error(
      `no ${platform} source matches both ${PLANTS[platform].files} and COMPILED in scripts/coverage.ts`,
    );
  return file;
}

function plant(platform: keyof typeof PLANTS): string | undefined {
  const file = plantedFile(platform);
  const full = path.join(repo, file);
  const original = readFileSync(full, "utf8");
  writeFileSync(full, `${original}${PLANTS[platform].fault}`);
  try {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["scripts/compile-hosts.ts", platform],
      { cwd: repo, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
    );
    if (status === 0)
      return `compile-hosts ${platform} passed with a planted compile error in ${file}`;
    if (!`${stdout}${stderr}`.includes(file))
      return `compile-hosts ${platform} failed on a planted compile error in ${file}, but its output doesn't name the file`;
    return undefined;
  } finally {
    writeFileSync(full, original);
  }
}

if (import.meta.main) {
  const problems = (["ios", "android"] as const).flatMap(
    (platform) => plant(platform) ?? [],
  );
  for (const problem of problems) process.stdout.write(`${problem}\n`);
  process.stdout.write(
    problems.length === 0
      ? `compile-hosts control: a planted compile error in ${plantedFile("ios")} and in ${plantedFile("android")} each turned compile-hosts red, naming the file\n`
      : `compile-hosts control: ${problems.length} problems\n`,
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
