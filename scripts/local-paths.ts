import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const RENAMED = [
  [homedir(), "/home"],
  [root, "/nativium"],
] as const;

export function rustFlags(own: Array<string> = []): NodeJS.ProcessEnv {
  const flags = [
    ...own,
    ...RENAMED.map(([from, to]) => `--remap-path-prefix=${from}=${to}`),
  ];
  return {
    CARGO_ENCODED_RUSTFLAGS: flags.join("\u{1F}"),
    ...(process.platform !== "win32" && cFlags()),
  };
}

export function cFlags(): NodeJS.ProcessEnv {
  const flags = RENAMED.map(([from, to]) => `-ffile-prefix-map=${from}=${to}`);
  return Object.fromEntries(
    ["CFLAGS", "CXXFLAGS"].map((name) => [
      name,
      [process.env[name], ...flags].filter((flag) => flag != null).join(" "),
    ]),
  );
}

export function cmakeCFlags(): Array<string> {
  const { CFLAGS, CXXFLAGS } = cFlags();
  return [
    `-DCMAKE_C_FLAGS=${CFLAGS}`,
    `-DCMAKE_CXX_FLAGS=${CXXFLAGS}`,
    `-DCMAKE_ASM_FLAGS=${CFLAGS}`,
  ];
}

const EMPTY_ZIP = "PK\u{5}\u{6}";

function isZip(file: string): boolean {
  return [".aar", ".jar"].includes(path.extname(file));
}

const DAWN_RELEASE = Buffer.from("/home/runner/work/dawn/dawn/");

function isNamed(contents: Buffer, text: string): boolean {
  let at = contents.indexOf(text);
  while (
    at !== -1 &&
    contents.subarray(at, at + DAWN_RELEASE.length).equals(DAWN_RELEASE)
  )
    at = contents.indexOf(text, at + 1);
  return at !== -1;
}

export function filesNaming(
  archive: string,
  text: string = homedir(),
): Array<string> {
  if (
    isZip(archive) &&
    readFileSync(archive).toString("latin1", 0, 4) === EMPTY_ZIP
  )
    return [];
  const folder = mkdtempSync(path.join(tmpdir(), "nativium-unpacked-"));
  try {
    if (isZip(archive)) execFileSync("unzip", ["-qo", archive, "-d", folder]);
    else execFileSync("tar", ["-xzf", archive, "-C", folder]);
    const found: Array<string> = [];
    const entries = readdirSync(folder, {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const name = path.relative(folder, file);
      if (isZip(file))
        for (const inner of filesNaming(file, text))
          found.push(`${name}/${inner}`);
      else if (isNamed(readFileSync(file), text)) found.push(name);
    }
    return found;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
