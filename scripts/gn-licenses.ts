import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { License } from "#core/native/output";
import { licenseIdentifier } from "#cli/hosts";

export const NOTICES = "--notices";

const THIRD_PARTY = /^\/\/((?:.*\/)?third_party\/[^/:(]+)/;
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice)/i;
const README = "README.chromium";
const COMPILED = new Set([
  "source_set",
  "static_library",
  "shared_library",
  "loadable_module",
]);

type Described = Record<
  string,
  { type: string; sources?: Array<string>; public?: Array<string> | "*" }
>;

function isInside(directory: string, parent: string): boolean {
  return directory === parent || directory.startsWith(`${parent}/`);
}

function libraryOf(src: string, file: string): string | null {
  let licensed: string | null = null;
  for (
    let directory = path.posix.dirname(file);
    directory !== ".";
    directory = path.posix.dirname(directory)
  ) {
    const root = path.join(src, directory);
    if (existsSync(path.join(root, README)))
      return licensed == null ||
        licensed === `${directory}/src` ||
        licensesOf(src, directory).some((license) =>
          isInside(license, path.join(src, licensed!)),
        )
        ? directory
        : licensed;
    if (licensed == null && licenseFiles(root).length > 0) licensed = directory;
  }
  return licensed;
}

function librariesBelow(src: string, directory: string): Array<string> {
  return readdirSync(path.join(src, directory), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.name === README)
    .map((entry) =>
      path.relative(src, entry.parentPath).replaceAll(path.sep, "/"),
    );
}

function compiledFiles(target: Described[string]): Array<string> {
  if (!COMPILED.has(target.type)) return [];
  return [
    ...(target.sources ?? []),
    ...(Array.isArray(target.public) ? target.public : []),
  ]
    .filter((file) => file.startsWith("//") && !file.startsWith("//out/"))
    .map((file) => file.slice(2));
}

function librariesOf(src: string, file: string): Array<string> {
  const library = libraryOf(src, file);
  const generated = /^(.+)\/gen\//.exec(file)?.[1];
  return [
    ...(library == null ? [] : [library]),
    ...(generated != null && existsSync(path.join(src, generated, "src"))
      ? librariesBelow(src, `${generated}/src`)
      : []),
  ];
}

export function libraryDirectories(
  src: string,
  deps: Array<string>,
  described: Described,
): Array<string> {
  const own = deps.filter((dep) => !dep.includes("("));
  const directories = new Set(
    own.flatMap((dep) => {
      const target = described[dep];
      if (target == null) throw new Error(`gn desc describes no ${dep}`);
      return compiledFiles(target).flatMap((file) => librariesOf(src, file));
    }),
  );
  for (const dep of own) {
    const directory = THIRD_PARTY.exec(dep)?.[1]?.replace(/^buildtools\//, "");
    if (
      directory != null &&
      [...directories].every((library) => !isInside(library, directory))
    )
      directories.add(directory);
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

function licenseFiles(directory: string): Array<string> {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map(({ name }) => path.join(directory, name))
    .toSorted((a, b) => a.localeCompare(b));
}

function readmeOf(src: string, directory: string): string {
  const file = path.join(src, directory, README);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function licensesOf(src: string, directory: string): Array<string> {
  const root = path.join(src, directory);
  const listed = field(readmeOf(src, directory), "License File");
  if (listed == null || listed === "")
    return (
      [root, path.join(root, "src")]
        .filter((folder) => existsSync(folder))
        .map((folder) => licenseFiles(folder))
        .find((found) => found.length > 0) ?? []
    );
  return listed
    .split(",")
    .map((file) => file.trim())
    .map((file) =>
      file.startsWith("//")
        ? path.join(src, file.slice(2))
        : path.join(root, file),
    );
}

export function directoryLicense(
  src: string,
  directory: string,
): License | null {
  if (!existsSync(path.join(src, directory)))
    throw new Error(`${directory} is linked but isn't in the checkout`);
  const readme = readmeOf(src, directory);
  if (
    /^shipped:\s*no\b/im.test(readme) ||
    field(readme, "License File") === "NOT_SHIPPED"
  )
    return null;
  const files = licensesOf(src, directory);
  if (files.length === 0 || files.some((file) => !existsSync(file)))
    throw new Error(
      `${directory} has no license file; give it a README.chromium with a License File field`,
    );
  const text = files
    .map((file) => readFileSync(file, "utf8").trim())
    .join("\n\n");
  return {
    name:
      field(readme, "Name") ?? path.basename(directory.replace(/\/src$/, "")),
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
  const describe = (...args: Array<string>): unknown =>
    JSON.parse(
      execFileSync("gn", ["desc", "--format=json", ...args], {
        cwd: src,
        env,
        encoding: "utf8",
        maxBuffer: 1024 * 1024 * 1024,
      }),
    );
  const deps = new Set(targets);
  for (const target of targets) {
    const linked = describe("--all", out, target) as Record<
      string,
      { deps?: Array<string> }
    >;
    const all = linked[target]?.deps ?? [];
    for (const dep of all) deps.add(dep);
  }
  const directories = libraryDirectories(
    src,
    [...deps],
    describe(out, "*") as Described,
  );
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
    ...directories
      .map((directory) => directoryLicense(src, directory))
      .filter((license) => license != null),
  ];
}

function noticesFile(library: string, platform: string): string {
  return path.join(
    import.meta.dirname,
    "licenses",
    `${library}-${platform}.json`,
  );
}

export function copiedNotices(library: string): Array<License> {
  return JSON.parse(
    readFileSync(noticesFile(library, "copied"), "utf8"),
  ) as Array<License>;
}

export function writeNotices(
  library: string,
  platform: string,
  collected: Array<License>,
): void {
  const file = noticesFile(library, platform);
  const earlier = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Array<License>)
    : [];
  writeFileSync(
    file,
    `${JSON.stringify(mergeNotices(earlier, collected), null, 2)}\n`,
  );
}

export function mergeNotices(
  earlier: Array<License>,
  collected: Array<License>,
): Array<License> {
  const [project, ...libraries] = collected.map((license) => ({
    ...license,
    text: license.text.replaceAll(/[ \t\r]+$/gm, "").trim(),
  }));
  if (project == null) throw new Error("no notices were collected");
  const kept = earlier[0]?.version === project.version ? earlier.slice(1) : [];
  const merged = new Map(
    [...kept, ...libraries].map((license) => [
      `${license.name}\n${license.text}`,
      license,
    ]),
  );
  return [
    project,
    ...[...merged.values()].toSorted((a, b) => a.name.localeCompare(b.name)),
  ];
}

export function readNotices(
  library: string,
  platform: string,
  revision: string,
): Array<License> {
  const file = noticesFile(library, platform);
  const notices = JSON.parse(readFileSync(file, "utf8")) as Array<License>;
  if (notices[0]?.version !== revision)
    throw new Error(
      `${path.basename(file)} lists the notices of ${library} ${notices[0]?.version ?? ""}, not ${revision}; write it again with the build script's --notices`,
    );
  return notices;
}
