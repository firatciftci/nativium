import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

export function tryPackages(
  packages: string,
  project: string,
  flags: Array<string> = [],
  linked: Record<string, string> = {},
): void {
  const tarballs = new Map<string, string>();
  const optional = new Set<string>();
  for (const file of readdirSync(packages)) {
    if (!file.endsWith(".tgz")) continue;
    const { name, optionalDependencies } = JSON.parse(
      execFileSync("tar", ["-xOzf", file, "package/package.json"], {
        cwd: packages,
        encoding: "utf8",
      }),
    ) as { name: string; optionalDependencies?: Record<string, string> };
    tarballs.set(name, path.join(packages, file));
    const dependencies = Object.keys(optionalDependencies ?? {});
    for (const dependency of dependencies)
      if (dependency.startsWith("@nativium/")) optional.add(dependency);
  }
  const create = tarballs.get("create-nativium");
  if (create == null)
    throw new Error(`no create-nativium tarball in ${packages}`);
  const unpacked = `${project}.create`;
  mkdirSync(unpacked, { recursive: true });
  execFileSync("tar", ["-xzf", path.relative(unpacked, create)], {
    cwd: unpacked,
  });
  execFileSync(
    process.execPath,
    [path.join(unpacked, "package", "src", "bin.js"), project, ...flags],
    { stdio: "inherit" },
  );
  const overrides = [
    ...[...tarballs].map(
      ([name, tarball]) => [name, `file:${tarball}`] as const,
    ),
    ...Object.entries(linked).map(
      ([name, directory]) => [name, `link:${directory}`] as const,
    ),
    ...[...optional]
      .filter((name) => !tarballs.has(name) && linked[name] == null)
      .map((name) => [name, "-"] as const),
  ].map(
    ([name, target]) =>
      `  ${JSON.stringify(name)}: ${JSON.stringify(target.replaceAll("\\", "/"))}\n`,
  );
  const workspace = path.join(project, "pnpm-workspace.yaml");
  const [own = "", listed = ""] = readFileSync(workspace, "utf8").split(
    "overrides:\n",
    2,
  );
  writeFileSync(workspace, `${own}overrides:\n${listed}${overrides.join("")}`);
}

if (import.meta.main) {
  const [packages, project, ...flags] = process.argv.slice(2);
  if (packages == null || project == null)
    throw new Error(
      "usage: node scripts/try-packages.ts <packed tarballs> <new project> [flags of create-nativium...]",
    );
  tryPackages(path.resolve(packages), path.resolve(project), flags);
}
