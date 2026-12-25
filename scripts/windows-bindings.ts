import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { bindingPackage, root } from "./pack-sources.ts";

export const WINDOWS_BINDINGS = ["win32-arm64-msvc", "win32-x64-msvc"];
const WORKFLOW = "windows.yml";
const STAMP = "BUILT.json";
const ADDONS = ["nativium-gpu.node", "nativium.node"];
const FETCH = "pnpm run windows-bindings";

export function headCommit(): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
}

function addons(directory: string): Array<string> {
  return readdirSync(directory).filter((name) => name.endsWith(".node"));
}

function stampOf(directory: string, commit: string): string {
  const files = ADDONS.map((name) => [
    name,
    createHash("sha256")
      .update(readFileSync(path.join(directory, name)))
      .digest("hex"),
  ]);
  return `${JSON.stringify({ commit, files: Object.fromEntries(files) as Record<string, string> }, null, 2)}\n`;
}

function isComplete(directory: string): boolean {
  return ADDONS.every((name) => existsSync(path.join(directory, name)));
}

export function takeBinding(
  downloaded: string,
  directory: string,
  commit: string,
): void {
  if (!isComplete(downloaded))
    throw new Error(
      `the Windows workflow's download for ${path.basename(directory)} doesn't hold ${ADDONS.join(" and ")}`,
    );
  const earlier = addons(directory);
  for (const name of [...earlier, STAMP])
    rmSync(path.join(directory, name), { force: true });
  for (const name of ADDONS)
    cpSync(path.join(downloaded, name), path.join(directory, name));
  writeFileSync(path.join(directory, STAMP), stampOf(directory, commit));
}

export function checkWindowsBindings(
  commit: string,
  directories = WINDOWS_BINDINGS.map((name) => bindingPackage(name)),
): void {
  for (const directory of directories) {
    const stamp = path.join(directory, STAMP);
    if (
      !existsSync(stamp) ||
      !isComplete(directory) ||
      readFileSync(stamp, "utf8") !== stampOf(directory, commit)
    )
      throw new Error(
        `${directory} doesn't hold what the Windows workflow built from ${commit}. Push that commit, run \`gh workflow run ${WORKFLOW}\` on it, and once it passes run \`${FETCH}\` and pack again`,
      );
  }
}

function gh(args: Array<string>): string {
  return execFileSync("gh", args, { cwd: root, encoding: "utf8" }).trim();
}

if (import.meta.main) {
  const commit = headCommit();
  const run = gh([
    "run",
    "list",
    `--workflow=${WORKFLOW}`,
    `--commit=${commit}`,
    "--status=success",
    "--limit=1",
    "--json=databaseId",
    "--jq=.[].databaseId",
  ]);
  if (run === "")
    throw new Error(
      `the Windows workflow hasn't passed on ${commit}. Push that commit, run \`gh workflow run ${WORKFLOW}\` on it, and once it passes run \`${FETCH}\` again`,
    );
  for (const name of WINDOWS_BINDINGS) {
    const downloaded = mkdtempSync(path.join(tmpdir(), `sn-${name}-`));
    try {
      gh(["run", "download", run, `--name=${name}`, `--dir=${downloaded}`]);
      takeBinding(downloaded, bindingPackage(name), commit);
    } finally {
      rmSync(downloaded, { recursive: true, force: true });
    }
    process.stdout.write(`${name} from run ${run} on ${commit}\n`);
  }
}
