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
export const FORBIDDEN = "NATIVIUM_TEST_FORBIDDEN";
export const COORDINATOR = "NATIVIUM_TEST_COORDINATOR_PORT";

export type Forbidden = { folders: Array<string>; port: number | null };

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

function real(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

export function forbiddenOf(home: string): Forbidden {
  const folders = [
    ".config/nativium",
    ".local/share/nativium/scheduler",
    ".cache/nativium/scheduler",
  ].map((name) => real(path.join(home, name)));
  try {
    const { url } = JSON.parse(
      readFileSync(path.join(home, ".config/nativium/scheduler.json"), "utf8"),
    ) as { url: string };
    const address = new URL(url);
    const port = Number(
      address.port === ""
        ? { "http:": 80, "https:": 443 }[address.protocol]
        : address.port,
    );
    return { folders, port: Number.isSafeInteger(port) ? port : null };
  } catch {
    return { folders, port: null };
  }
}

export function outermost(folders: Array<string>): Array<string> {
  return folders.filter((folder) =>
    folders.every((other) => !folder.startsWith(`${other}${path.sep}`)),
  );
}

export function sandboxed(
  outputs: Array<string>,
  forbidden: Forbidden,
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
    const subpaths = (folders: Array<string>) =>
      folders.map((folder) => `(subpath ${JSON.stringify(folder)})`).join(" ");
    const network =
      forbidden.port == null
        ? ""
        : `(deny network-outbound (remote tcp "*:${forbidden.port}"))`;
    return {
      command: "/usr/bin/sandbox-exec",
      args: [
        "-p",
        `(version 1)(allow default)(deny file-write*)(allow file-write* ${subpaths([...outputs, "/dev"])})(deny file-read* file-write* ${subpaths(forbidden.folders)})${network}(deny mach-lookup ${services})(allow process-exec ${tools} (with no-sandbox))`,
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
      ...forbidden.folders.flatMap((folder) =>
        existsSync(folder)
          ? ["--tmpfs", folder, "--chmod", "0000", folder]
          : [],
      ),
      ...(forbidden.port == null ? [] : ["--unshare-net"]),
      "--",
      command,
      ...args,
    ],
  };
}
