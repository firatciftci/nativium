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
export const SEALED = "NATIVIUM_TEST_SEALED";
export const COORDINATOR = "NATIVIUM_TEST_COORDINATOR_PORT";

export type Forbidden = { folders: Array<string>; port: number | null };

const NO_APPS = "(deny lsopen)";
const APPS_DENIED = `import ctypes, sys
print(ctypes.CDLL("/usr/lib/libsandbox.dylib").sandbox_check(int(sys.argv[1]), b"lsopen", 0))`;
const AUDIO = ["com.apple.audio.audiohald", "com.apple.audio.coreaudiod"];
const UNSANDBOXED = ["/bin/ps"];
const LANDLOCK = `
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
port = int(sys.argv[1])
abi = libc.syscall(444, None, ctypes.c_size_t(0), ctypes.c_uint32(1))
if abi < 4:
    print("infrastructure failure: the test sandbox denies the scheduler coordinator's port %d with Landlock TCP rules, which need Landlock ABI 4 (Linux 6.7), and this kernel offers ABI %d" % (port, max(abi, 0)), flush=True)
    sys.exit(75)
def check(result, name):
    if result < 0:
        error = ctypes.get_errno()
        raise OSError(error, "%s: %s" % (name, os.strerror(error)))
    return result
ruleset = (ctypes.c_uint64 * 2)(0, 2)
fd = check(libc.syscall(444, ctypes.byref(ruleset), ctypes.c_size_t(16), ctypes.c_uint32(0)), "landlock_create_ruleset")
rule = (ctypes.c_uint64 * 2)(2, 0)
for allowed in range(1, 65536):
    if allowed != port:
        rule[1] = allowed
        check(libc.syscall(445, fd, 2, ctypes.byref(rule), ctypes.c_uint32(0)), "landlock_add_rule")
check(libc.prctl(38, 1, 0, 0, 0), "prctl")
check(libc.syscall(446, fd, ctypes.c_uint32(0)), "landlock_restrict_self")
os.execvp(sys.argv[2], sys.argv[2:])
`;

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

export function outputsOf(root: string): Array<string> {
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

export function isKeptFromApps(pid: number): boolean {
  const answer = execFileSync(
    "/usr/bin/python3",
    ["-I", "-c", APPS_DENIED, String(pid)],
    { encoding: "utf8" },
  );
  return answer.trim() === "1";
}

export function withoutApps(
  command: string,
  args: Array<string>,
): { command: string; args: Array<string> } {
  if (process.platform !== "darwin" || isKeptFromApps(process.pid))
    return { command, args };
  return {
    command: "/usr/bin/sandbox-exec",
    args: ["-p", `(version 1)(allow default)${NO_APPS}`, command, ...args],
  };
}

export function sandboxed(
  outputs: Array<string>,
  forbidden: Forbidden,
  sealed: string | null,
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
    const seal =
      sealed == null ? "" : `(deny file-write* ${subpaths([sealed])})`;
    return {
      command: "/usr/bin/sandbox-exec",
      args: [
        "-p",
        `(version 1)(allow default)(deny file-write*)(allow file-write* ${subpaths([...outputs, "/dev"])})${seal}(deny file-read* file-write* ${subpaths(forbidden.folders)})${network}(deny mach-lookup ${services})${NO_APPS}(allow process-exec ${tools} (with no-sandbox))`,
        command,
        ...args,
      ],
    };
  }
  const bwrap = [
    "bwrap",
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
    ...(sealed == null ? [] : ["--ro-bind", sealed, sealed]),
    ...forbidden.folders.flatMap((folder) =>
      existsSync(folder) ? ["--tmpfs", folder, "--chmod", "0000", folder] : [],
    ),
    "--",
    command,
    ...args,
  ];
  if (forbidden.port == null) return { command: "bwrap", args: bwrap.slice(1) };
  return {
    command: "python3",
    args: ["-c", LANDLOCK, String(forbidden.port), ...bwrap],
  };
}
