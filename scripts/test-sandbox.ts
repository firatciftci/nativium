import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export const SANDBOX = "NATIVIUM_SANDBOX";

const AUDIO = ["com.apple.audio.audiohald", "com.apple.audio.coreaudiod"];
const UNSANDBOXED = ["/bin/ps"];

function workspaceModules(root: string): Array<string> {
  const manifests = execFileSync(
    "git",
    ["ls-files", "--", "package.json", "*/package.json"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((line) => line !== "");
  const folders = new Set([path.join(root, "node_modules")]);
  for (const manifest of manifests) {
    const folder = path.join(root, path.dirname(manifest), "node_modules");
    if (existsSync(folder)) folders.add(folder);
  }
  return [...folders];
}

function expanded(root: string, name: string): Array<string> {
  const [before = "", after] = name.split("/*/", 2);
  if (after == null) return [path.join(root, name)];
  const parent = path.join(root, before);
  return readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name, after));
}

export function outputsOf(root: string, store: string): Array<string> {
  const declared = JSON.parse(
    readFileSync(path.join(root, "tools", "test-outputs.json"), "utf8"),
  ) as Record<string, Record<string, string> | undefined>;
  const names = (section: string) => Object.keys(declared[section] ?? {});
  const folders = [
    os.tmpdir(),
    ...(process.platform === "darwin"
      ? [
          "/private/tmp",
          "/private/var/tmp",
          ...["DARWIN_USER_TEMP_DIR", "DARWIN_USER_CACHE_DIR"].map((name) =>
            execFileSync("getconf", [name], { encoding: "utf8" }).trim(),
          ),
        ]
      : ["/tmp", "/var/tmp"]),
    store,
    ...[...names("home"), ...names(process.platform)].map((name) =>
      path.join(os.homedir(), name),
    ),
    ...names("checkout").flatMap((name) => expanded(root, name)),
  ];
  const outputs = new Set<string>();
  const add = (folder: string) => {
    mkdirSync(folder, { recursive: true });
    outputs.add(realpathSync(folder));
  };
  for (const folder of folders) add(folder);
  for (const modules of workspaceModules(root))
    for (const name of names("workspace")) add(path.join(modules, name));
  for (const name of names("checkoutFiles")) {
    const file = path.join(root, name);
    if (!existsSync(file)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "");
    }
    outputs.add(realpathSync(file));
  }
  return outermost([...outputs]);
}

export function outermost(folders: Array<string>): Array<string> {
  return folders.filter((folder) =>
    folders.every((other) => !folder.startsWith(`${other}${path.sep}`)),
  );
}

export function sandboxed(
  outputs: Array<string>,
  command: string,
  args: Array<string>,
): { command: string; args: Array<string> } {
  if (process.platform === "darwin") {
    const services = AUDIO.map(
      (name) => `(global-name ${JSON.stringify(name)})`,
    ).join(" ");
    const tools = UNSANDBOXED.map(
      (tool) => `(literal ${JSON.stringify(tool)})`,
    ).join(" ");
    const allowed = [...outputs, "/dev"]
      .map((folder) => `(subpath ${JSON.stringify(folder)})`)
      .join(" ");
    return {
      command: "/usr/bin/sandbox-exec",
      args: [
        "-p",
        `(version 1)(allow default)(deny file-write*)(allow file-write* ${allowed})(deny mach-lookup ${services})(allow process-exec ${tools} (with no-sandbox))`,
        command,
        ...args,
      ],
    };
  }
  return {
    command: "bwrap",
    args: [
      "--ro-bind",
      "/",
      "/",
      "--dev-bind",
      "/dev",
      "/dev",
      "--bind",
      "/proc",
      "/proc",
      ...outputs.flatMap((folder) => ["--bind", folder, folder]),
      "--",
      command,
      ...args,
    ],
  };
}
