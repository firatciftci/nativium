import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { License } from "#core/native/output";
import { licenseIdentifier } from "#cli/hosts";

const THIRD_PARTY = /^\/\/((?:.*\/)?third_party\/[^/:(]+)/;
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice)/i;

export function thirdPartyDirectories(
  described: Record<string, { deps?: Array<string> }>,
): Array<string> {
  const directories = new Set<string>();
  const deps = Object.values(described).flatMap((target) => target.deps ?? []);
  for (const dep of deps) {
    if (dep.includes("(")) continue;
    const directory = THIRD_PARTY.exec(dep)?.[1];
    if (directory != null) directories.add(directory);
  }
  return [...directories].toSorted((a, b) => a.localeCompare(b));
}

function field(readme: string, name: string): string | null {
  return (
    new RegExp(String.raw`^${name}:[ \t]*(.*)$`, "im")
      .exec(readme)?.[1]
      ?.trim() ?? null
  );
}

export function directoryLicense(
  src: string,
  directory: string,
): License | null {
  const root = path.join(src, directory);
  const readmeFile = path.join(root, "README.chromium");
  const readme = existsSync(readmeFile) ? readFileSync(readmeFile, "utf8") : "";
  if (/^shipped:\s*no\b/im.test(readme)) return null;
  const listed = field(readme, "License File");
  if (listed === "NOT_SHIPPED") return null;
  const files =
    listed == null || listed === ""
      ? existsSync(root)
        ? readdirSync(root)
            .filter((file) => LICENSE_FILE.test(file))
            .toSorted((a, b) => a.localeCompare(b))
            .map((file) => path.join(root, file))
        : []
      : listed
          .split(",")
          .map((file) => file.trim())
          .map((file) =>
            file.startsWith("//")
              ? path.join(src, file.slice(2))
              : path.join(root, file),
          );
  if (files.length === 0 || files.some((file) => !existsSync(file)))
    throw new Error(
      `${directory} has no license file; give it a README.chromium with a License File field`,
    );
  const text = files
    .map((file) => readFileSync(file, "utf8").trim())
    .join("\n\n");
  return {
    name: field(readme, "Name") ?? path.basename(directory),
    version: field(readme, "Version") ?? field(readme, "Revision") ?? "",
    identifier:
      field(readme, "License") ?? licenseIdentifier(text) ?? "NOASSERTION",
    text,
  };
}

export function gnNotices({
  src,
  out,
  targets,
  env,
  project,
}: {
  src: string;
  out: string;
  targets: Array<string>;
  env: NodeJS.ProcessEnv;
  project: { name: string; version: string; files: Array<string> };
}): Array<License> {
  const directories = new Set<string>();
  for (const target of targets) {
    const described = JSON.parse(
      execFileSync("gn", ["desc", "--all", "--format=json", out, target], {
        cwd: src,
        env,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
      }),
    ) as Record<string, { deps?: Array<string> }>;
    for (const directory of thirdPartyDirectories(described))
      directories.add(directory);
  }
  const text = project.files
    .map((file) => readFileSync(path.join(src, file), "utf8").trim())
    .join("\n\n");
  return [
    {
      name: project.name,
      version: project.version,
      identifier: licenseIdentifier(text) ?? "NOASSERTION",
      text,
    },
    ...[...directories]
      .toSorted((a, b) => a.localeCompare(b))
      .map((directory) => directoryLicense(src, directory))
      .filter((license) => license != null),
  ];
}

export function writeNotices(
  destination: string,
  notices: Array<License>,
): void {
  writeFileSync(
    path.join(destination, "licenses.json"),
    `${JSON.stringify(notices)}\n`,
  );
}
