import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const [packages, project] = process.argv
  .slice(2)
  .map((argument) => path.resolve(argument));
if (packages == null || project == null)
  throw new Error(
    "usage: node scripts/try-packages.ts <packed tarballs> <new project>",
  );

const tarballs = new Map<string, string>();
for (const file of readdirSync(packages)) {
  if (!file.endsWith(".tgz")) continue;
  const { name } = JSON.parse(
    execFileSync("tar", ["-xOzf", file, "package/package.json"], {
      cwd: packages,
      encoding: "utf8",
    }),
  ) as { name: string };
  tarballs.set(name, path.join(packages, file));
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
  [path.join(unpacked, "package", "src", "bin.js"), project],
  { stdio: "inherit" },
);
const overrides = [...tarballs].map(
  ([name, tarball]) =>
    `  ${JSON.stringify(name)}: ${JSON.stringify(`file:${tarball.replaceAll("\\", "/")}`)}\n`,
);
appendFileSync(
  path.join(project, "pnpm-workspace.yaml"),
  `overrides:\n${overrides.join("")}`,
);
