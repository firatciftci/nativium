import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const SKIPPED = /\.test\.ts$|\.d\.ts$|\/(?:fixtures|test|src|a11y)\//;
const NAMING = [
  ":(glob)**/package.json",
  "scripts",
  "tools",
  "packages",
  "apps",
  "frameworks",
  ".github",
  "eslint.config.js",
  "vitest.config.ts",
  "knip.json",
];

function git(args: Array<string>): Array<string> {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\n")
    .filter((line) => line !== "");
}

const imports = Object.entries(
  (
    JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
      imports: Record<string, string>;
    }
  ).imports,
);

function resolved(specifier: string): string {
  for (const [from, to] of imports) {
    const prefix = from.slice(0, -1);
    if (from.endsWith("*") && specifier.startsWith(prefix))
      return path.basename(
        `${to.slice(0, to.indexOf("*"))}${specifier.slice(prefix.length)}${to.slice(to.indexOf("*") + 1)}`,
      );
  }
  return specifier;
}

const namers = new Map<string, Set<string>>();
const mentions = git([
  "grep",
  "-o",
  "-I",
  "-E",
  String.raw`[A-Za-z0-9_+.-]+\.ts|#[A-Za-z-]+/[A-Za-z0-9_/+-]+`,
  "--",
  ...NAMING,
]);
for (const line of mentions) {
  const at = line.indexOf(":");
  const name = resolved(line.slice(at + 1));
  const files = namers.get(name) ?? new Set<string>();
  files.add(line.slice(0, at));
  namers.set(name, files);
}

const unnamed = git(["ls-files", "--", "scripts/*.ts", "tools/*.ts"]).filter(
  (file) =>
    !SKIPPED.test(file) &&
    [...(namers.get(path.basename(file)) ?? [])].every(
      (namer) => namer === file,
    ),
);
for (const file of unnamed)
  process.stdout.write(
    `${file}: no package script, script, or tool names it; give it a package script or delete it\n`,
  );
process.exitCode = unnamed.length > 0 ? 1 : 0;
