import { Buffer } from "node:buffer";
import childProcess from "node:child_process";
import fs from "node:fs";
import module from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import workerThreads from "node:worker_threads";

export type Entry =
  | { kind: "read" | "tree" | "write"; path: string }
  | { kind: "opaque"; reason: string; at?: string }
  | { kind: "denied"; path: string }
  | { kind: "refused"; reason: string }
  | { kind: "begin" }
  | { kind: "provide"; key: string; value: string };

export type Tracer = {
  begin: (file: string) => void;
  emit: (entry: Entry) => void;
};

type Access = "read" | "tree" | "write";

const PURE_ADDONS = new Set([
  "@rolldown/binding initTraceSubscriber",
  "@rolldown/binding startAsyncRuntime",
  "@rolldown/binding shutdownAsyncRuntime",
  "@rolldown/binding trackOutputExternalMemory",
  "@rolldown/binding parse",
  "@rolldown/binding parseSync",
  "@rolldown/binding TsconfigCache",
  "@rolldown/binding enhancedTransform",
  "@rolldown/binding enhancedTransformSync",
  "@rolldown/binding BindingCallableBuiltinPlugin",
  "@solidjs/compiler transform",
  "@solidjs/compiler transformSourceNames",
  "@solidjs/compiler transformLazy",
  "@solidjs/compiler transformRefresh",
  "@oxfmt/binding format",
  "@napi-rs/canvas _argumentCounts",
  "@napi-rs/canvas _imageDataConstructor",
  "@oxc-parser/binding parseSync",
  "@oxc-parser/binding rawTransferSupported",
  "@rollup/rollup parse",
  "@rollup/rollup parseAsync",
  "@rollup/rollup xxhashBase64Url",
  "@astrojs/compiler-binding compileAstroSync",
  "@astrojs/compiler-binding extractStylesSync",
  "lightningcss transform",
]);
const PURE_COMMANDS = new Set([
  "sw_vers -productVersion",
  "git rev-list --max-parents=0 HEAD",
  "git worktree list --porcelain",
]);
const LISTING_FLAGS = new Set([
  "-z",
  "-c",
  "--cached",
  "-s",
  "--stage",
  "-m",
  "--modified",
  "-o",
  "--others",
  "--exclude-standard",
  "--full-name",
]);
const READS = [
  "readFile",
  "exists",
  "stat",
  "lstat",
  "access",
  "readlink",
  "realpath",
  "opendir",
];
const WRITES = ["writeFile", "appendFile", "truncate", "utimes", "chmod"];
const SPAWNS = ["spawn", "spawnSync", "execFile", "execFileSync"];

const directory = process.env.NATIVIUM_TEST_TRACE;
const root =
  process.env.NATIVIUM_TEST_ROOT ?? path.resolve(import.meta.dirname, "..");
const home = process.env.HOME ?? "";
const browsers =
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  path.join(
    home,
    process.platform === "darwin" ? "Library/Caches" : ".cache",
    "ms-playwright",
  );
const hermes = path.join(home, ".cache/nativium/hermes");
const openFile = fs.openSync;
const writeFile = fs.writeSync;
const realpath = fs.realpathSync;
const canonical = fs.realpathSync.native;
const hasFile = fs.existsSync;
const readText = fs.readFileSync;
const statOf = fs.statSync;
const linkStatOf = fs.lstatSync;
const outputs = (process.env.NATIVIUM_TEST_OUTPUTS ?? "")
  .split(path.delimiter)
  .filter(Boolean);
const forbidden = (process.env.NATIVIUM_TEST_FORBIDDEN ?? "")
  .split(path.delimiter)
  .filter(Boolean)
  .map((folder) => resolved(folder));
const sealed = process.env.NATIVIUM_TEST_SEALED;
const coordinator = Number(process.env.NATIVIUM_TEST_COORDINATOR_PORT);
const seen = new Set<string>();
const declared = declaredPrograms();
const state = { file: process.env.NATIVIUM_TEST_TRACE_FILE ?? "", fd: -1 };

function emit(entry: Entry): void {
  if (directory == null || state.file === "") return;
  const key = `${state.file}\0${JSON.stringify(entry)}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (entry.kind === "opaque") {
    const at = new Error("trace").stack
      ?.split("\n")
      .slice(1)
      .find((line) => !line.includes(import.meta.url))
      ?.trim();
    if (at != null) entry.at = at;
  }
  if (state.fd < 0)
    state.fd = openFile(
      path.join(directory, `${process.pid}-${workerThreads.threadId}.jsonl`),
      "a",
    );
  writeFile(state.fd, `${JSON.stringify({ file: state.file, ...entry })}\n`);
}

function declaredPrograms(): Array<{ files: string; program: string }> {
  const file = path.join(root, "tools", "test-programs.json");
  if (directory == null || !hasFile(file)) return [];
  const table = JSON.parse(readText(file, "utf8")) as Record<
    string,
    Record<string, string>
  >;
  const pairs: Array<{ files: string; program: string }> = [];
  for (const [files, programs] of Object.entries(table))
    for (const program of Object.keys(programs)) {
      if (/[*?[\]{}/\\]/.test(program))
        throw new Error(
          `tools/test-programs.json declares "${program}" for ${files}: name one program by its file name, not a pattern or a path`,
        );
      pairs.push({ files, program });
    }
  return pairs;
}

function isDeclared(command: string): boolean {
  const name = path.basename(command);
  return declared.some(
    ({ files, program }) =>
      program === name && path.matchesGlob(state.file, files),
  );
}

function isOutside(name: string): boolean {
  return name.startsWith("..") || path.isAbsolute(name);
}

function hasNodeModules(name: string): boolean {
  return name.split(path.sep).includes("node_modules");
}

function pathOf(target: unknown): string | undefined {
  if (typeof target === "string") return target;
  if (target instanceof URL) return target.href;
  if (Buffer.isBuffer(target)) return target.toString("utf8");
  return undefined;
}

function isPresent(target: unknown): boolean {
  const given = pathOf(target);
  if (given == null) return false;
  try {
    return (
      linkStatOf(given.startsWith("file:") ? fileURLToPath(given) : given, {
        throwIfNoEntry: false,
      }) != null
    );
  } catch {
    return false;
  }
}

function inside(target: unknown): string | undefined {
  const given = pathOf(target);
  if (given == null || given.includes("\0")) return undefined;
  if (!given.startsWith("file:") && /^[a-z][\w+.-]*:/i.test(given))
    return undefined;
  const file = given.startsWith("file:") ? fileURLToPath(given) : given;
  let relative = path.relative(root, path.resolve(file));
  if (isOutside(relative)) return undefined;
  if (hasNodeModules(relative)) {
    try {
      relative = path.relative(root, realpath(path.join(root, relative)));
    } catch {
      return undefined;
    }
    if (isOutside(relative) || hasNodeModules(relative)) return undefined;
  }
  if (relative === ".git" || relative.startsWith(`.git${path.sep}`))
    return undefined;
  return relative === "" ? "." : relative;
}

const UNTRACKED = [
  os.tmpdir(),
  realpath(os.tmpdir()),
  "/tmp",
  "/private/tmp",
  "/var/folders",
  "/private/var/folders",
  "/dev",
  "/proc",
  "/sys",
  path.join(home, ".cache/nativium/test-results"),
];

function outside(target: unknown): string | undefined {
  const given = pathOf(target);
  if (given == null || given.includes("\0")) return undefined;
  if (!given.startsWith("file:") && /^[a-z][\w+.-]*:/i.test(given))
    return undefined;
  const file = path.resolve(
    given.startsWith("file:") ? fileURLToPath(given) : given,
  );
  let real = file;
  try {
    real = canonical(file);
  } catch {}
  if (real !== file) return inside(real) ?? outside(real);
  if (hasNodeModules(file)) return undefined;
  return UNTRACKED.some(
    (prefix) => file === prefix || file.startsWith(`${prefix}${path.sep}`),
  )
    ? undefined
    : file;
}

function resolved(file: string): string {
  const rest = [path.basename(file)];
  for (
    let folder = path.dirname(file);
    folder !== path.dirname(folder);
    folder = path.dirname(folder)
  ) {
    try {
      return path.join(canonical(folder), ...rest.toReversed());
    } catch {
      rest.push(path.basename(folder));
    }
  }
  return file;
}

function checkWrite(target: unknown): void {
  const given = pathOf(target);
  if (given == null || outputs.length === 0 || given.includes("\0")) return;
  if (!given.startsWith("file:") && /^[a-z][\w+.-]*:/i.test(given)) return;
  const file = resolved(
    path.resolve(given.startsWith("file:") ? fileURLToPath(given) : given),
  );
  const isIn = (folder: string) =>
    file === folder || file.startsWith(`${folder}${path.sep}`);
  if (sealed != null && isIn(sealed))
    emit({
      kind: "refused",
      reason: `wrote ${file}, inside the test results store, which only the process outside the test sandbox writes: a test that needs a store names its own folder in NATIVIUM_TEST_STORE`,
    });
  else if ([...outputs, "/dev"].every((output) => !isIn(output)))
    emit({ kind: "denied", path: file });
}

function checkForbidden(target: unknown): void {
  const given = pathOf(target);
  if (given == null || forbidden.length === 0 || given.includes("\0")) return;
  if (!given.startsWith("file:") && /^[a-z][\w+.-]*:/i.test(given)) return;
  const file = resolved(
    path.resolve(given.startsWith("file:") ? fileURLToPath(given) : given),
  );
  const folder = forbidden.find(
    (entry) => file === entry || file.startsWith(`${entry}${path.sep}`),
  );
  if (folder != null)
    emit({
      kind: "refused",
      reason: `reached ${file}, inside ${folder}, which holds this machine's scheduler settings and installs, so the sandbox denied it: give the test its own HOME, or a fixture coordinator through NATIVIUM_SCHEDULER_URL and NATIVIUM_SCHEDULER_TOKEN`,
    });
}

function note(kind: Access, target: unknown, canDeny = true): void {
  checkForbidden(target);
  if (kind === "write" && canDeny) checkWrite(target);
  const relative = inside(target) ?? outside(target);
  if (relative != null) emit({ kind, path: relative });
}

function opaque(reason: string): void {
  emit({ kind: "opaque", reason });
}

function wrap(
  table: object,
  name: string,
  before: (args: Array<unknown>) => void,
): void {
  const original: unknown = Reflect.get(table, name);
  if (typeof original !== "function") return;
  const wrapped = function (this: unknown, ...args: Array<unknown>): unknown {
    before(args);
    return Reflect.apply(original, this, args) as unknown;
  };
  for (const key of Reflect.ownKeys(original)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(original, key);
    if (key === "prototype" || descriptor == null) continue;
    const custom: unknown = descriptor.value;
    if (typeof custom === "function" && key === promisify.custom)
      descriptor.value = function (
        this: unknown,
        ...args: Array<unknown>
      ): unknown {
        before(args);
        return Reflect.apply(custom, this, args) as unknown;
      };
    Object.defineProperty(wrapped, key, descriptor);
  }
  Reflect.set(table, name, wrapped);
}

function field(options: unknown, key: string): unknown {
  return typeof options === "object" && options != null
    ? Reflect.get(options, key)
    : undefined;
}

function openFlags(flags: unknown): Array<Access> {
  if (flags == null) return ["read"];
  if (typeof flags === "number") {
    const access = flags & 3;
    if (access === fs.constants.O_RDONLY) return ["read"];
    return access === fs.constants.O_RDWR ? ["read", "write"] : ["write"];
  }
  const text = String(flags);
  if (text.includes("+")) return ["read", "write"];
  return [/[wa]/.test(text) ? "write" : "read"];
}

function watch(table: object, names: Array<string>, kinds: Array<Access>) {
  for (const name of names)
    wrap(table, name, (args) => {
      for (const [index, kind] of kinds.entries()) note(kind, args[index]);
    });
}

function patchFileSystem(table: object, isSync: boolean): void {
  const names = (...bases: Array<string>) =>
    isSync ? bases.flatMap((base) => [base, `${base}Sync`]) : bases;
  watch(table, names(...READS), ["read"]);
  watch(table, names(...WRITES), ["write"]);
  for (const name of names("rm", "rmdir", "unlink"))
    wrap(table, name, (args) => {
      note("write", args[0], isPresent(args[0]));
    });
  for (const name of names("mkdir", "mkdtemp"))
    wrap(table, name, (args) => {
      const given = pathOf(args[0]);
      const isFolder =
        name.startsWith("mkdir") &&
        given != null &&
        statOf(given, { throwIfNoEntry: false })?.isDirectory() === true;
      note("write", args[0], !isFolder);
    });
  watch(table, names("copyFile"), ["read", "write"]);
  watch(table, names("cp"), ["tree", "write"]);
  watch(table, names("rename"), ["write", "write"]);
  watch(table, names("link"), ["read", "write"]);
  for (const name of names("symlink"))
    wrap(table, name, (args) => {
      note("write", args[1]);
    });
  for (const name of names("readdir"))
    wrap(table, name, (args) => {
      note(field(args[1], "recursive") === true ? "tree" : "read", args[0]);
    });
  for (const name of names("open"))
    wrap(table, name, (args) => {
      const kinds = openFlags(args[1]);
      for (const kind of kinds) note(kind, args[0]);
    });
  for (const name of names("glob"))
    wrap(table, name, (args) => {
      const patterns: Array<unknown> = [args[0]].flat();
      const isLocal = patterns.every(
        (pattern) =>
          typeof pattern === "string" &&
          !path.isAbsolute(pattern) &&
          !pattern.split("/").includes(".."),
      );
      const cwd = field(args[1], "cwd");
      if (isLocal) note("tree", typeof cwd === "string" ? cwd : process.cwd());
      else opaque("fs.glob");
    });
  if (!isSync) return;
  watch(table, ["createReadStream"], ["read"]);
  watch(table, ["createWriteStream"], ["write"]);
}

function resolveCommand(command: string): string {
  if (command.includes("/")) return path.resolve(command);
  const folders = (process.env.PATH ?? "").split(path.delimiter);
  for (const folder of folders) {
    const candidate = path.join(folder, command);
    if (hasFile(candidate)) return candidate;
  }
  return command;
}

function withTrace(env: unknown): Record<string, unknown> {
  const base: Record<string, unknown> =
    typeof env === "object" && env != null ? { ...env } : { ...process.env };
  const preload = `--import=${import.meta.url}`;
  const options =
    typeof base.NODE_OPTIONS === "string" ? base.NODE_OPTIONS : "";
  const isOwn =
    typeof base.NATIVIUM_TEST_TRACE === "string" &&
    base.NATIVIUM_TEST_TRACE !== directory;
  return {
    ...base,
    NODE_OPTIONS: options.includes(preload)
      ? options
      : `${options} ${preload}`.trim(),
    ...(!isOwn && {
      NATIVIUM_TEST_TRACE: directory,
      NATIVIUM_TEST_TRACE_FILE: state.file,
    }),
  };
}

function isNode(command: string, resolved: string): boolean {
  const name = path.basename(command);
  return (
    name === "node" ||
    name === "pnpm" ||
    resolved === process.execPath ||
    resolved.includes(`${path.sep}node_modules${path.sep}.bin${path.sep}`)
  );
}

function listedSpecs(args: Array<unknown>): Array<string> | undefined {
  const separator = args.indexOf("--");
  const specs: Array<string> = [];
  for (const [index, arg] of args.entries()) {
    if (typeof arg !== "string") return undefined;
    const isSpec = separator === -1 ? !arg.startsWith("-") : index > separator;
    if (isSpec) specs.push(arg);
    else if (arg !== "--" && !LISTING_FLAGS.has(arg)) return undefined;
  }
  const kept = specs.filter((spec) => !/^:[!^]/.test(spec));
  return kept.some((spec) => spec.startsWith(":")) ? undefined : kept;
}

function didTraceGitFiles(args: Array<unknown>, options: unknown): boolean {
  const specs = args[0] === "ls-files" ? listedSpecs(args.slice(1)) : undefined;
  if (specs == null) return false;
  const cwd = field(options, "cwd");
  const base = typeof cwd === "string" ? cwd : process.cwd();
  for (const spec of specs) note("tree", path.resolve(base, spec));
  return true;
}

function classify(
  command: string,
  args: Array<unknown>,
  options: unknown,
): unknown {
  const line = [command, ...args].join(" ");
  if (PURE_COMMANDS.has(line)) return options;
  refuseSharedDerivedData(command, args);
  const shell = field(options, "shell");
  if (shell != null && shell !== false) {
    opaque(`shell ${line.slice(0, 80)}`);
    return options;
  }
  const resolved = resolveCommand(command);
  if (isNode(command, resolved))
    return {
      ...(typeof options === "object" && options),
      env: withTrace(field(options, "env")),
    };
  if (path.basename(command) === "git" && didTraceGitFiles(args, options))
    return options;
  if (isDeclared(command)) {
    const cwd = field(options, "cwd");
    noteBinary(resolved, args, typeof cwd === "string" ? cwd : process.cwd());
    return {
      ...(typeof options === "object" && options),
      env: withTrace(field(options, "env")),
    };
  }
  if (inside(resolved) != null) noteBinary(resolved, args);
  else if (resolved.startsWith(browsers)) refuseSandboxed(resolved, args);
  else if (!resolved.startsWith(hermes))
    opaque(`spawn ${path.basename(command)}`);
  return options;
}

const XCODE_ACTIONS = new Set([
  "-list",
  "build",
  "build-for-testing",
  "test",
  "test-without-building",
  "archive",
  "analyze",
  "clean",
  "-resolvePackageDependencies",
]);

function refuseSharedDerivedData(command: string, args: Array<unknown>): void {
  const words = [command, ...args];
  const at = words.findIndex(
    (word) => typeof word === "string" && path.basename(word) === "xcodebuild",
  );
  const hasOwn = words.some(
    (word) =>
      word === "-derivedDataPath" ||
      (typeof word === "string" &&
        word.startsWith("-IDECustomDerivedDataLocation=")),
  );
  if (at === -1 || hasOwn) return;
  const action = words
    .slice(at + 1)
    .find((arg) => typeof arg === "string" && XCODE_ACTIONS.has(arg));
  if (action == null) return;
  emit({
    kind: "refused",
    reason: `started xcodebuild ${String(action)} without its own DerivedData folder, so Xcode wrote into ~/Library/Developer/Xcode/DerivedData, which no checkout holds and nothing reclaims: pass -derivedDataPath, or -IDECustomDerivedDataLocation=<folder> for -list, inside the test's own folder`,
  });
}

function refuseSandboxed(binary: string, args: Array<unknown>): void {
  const name = path.basename(binary);
  if (/chrom/i.test(name) && !args.includes("--no-sandbox"))
    emit({
      kind: "refused",
      reason: `started ${name} without --no-sandbox, and Chromium can't start its own sandbox inside the test sandbox, so its renderers crash: pass --no-sandbox, as Playwright does`,
    });
}

function noteBinary(
  binary: string,
  args: Array<unknown>,
  cwd = process.cwd(),
): void {
  note("read", binary);
  for (const arg of args) {
    if (typeof arg !== "string" || arg === "") continue;
    const file = path.resolve(cwd, arg);
    const stat = statOfArgument(file);
    if (stat != null) note(stat.isDirectory() ? "tree" : "read", file);
  }
}

function statOfArgument(file: string): fs.Stats | undefined {
  try {
    return statOf(file, { throwIfNoEntry: false });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENAMETOOLONG" || error.code === "ENOTDIR")
    )
      return undefined;
    throw error;
  }
}

function patchSpawn(name: string): void {
  wrap(childProcess, name, (args) => {
    if (state.file === "") return;
    const [command, list] = args;
    if (typeof command !== "string") {
      opaque("spawn");
      return;
    }
    const at = Array.isArray(list) ? 2 : 1;
    const options = typeof args[at] === "function" ? undefined : args[at];
    const replaced = classify(
      command,
      Array.isArray(list) ? list : [],
      options,
    );
    if (replaced === options) return;
    if (typeof args[at] === "function") args.splice(at, 0, replaced);
    else args[at] = replaced;
  });
}

function patchFork(): void {
  wrap(childProcess, "fork", (args) => {
    if (state.file === "") return;
    note("read", args[0]);
    const at = Array.isArray(args[1]) ? 2 : 1;
    const options = args[at];
    args[at] = {
      ...(typeof options === "object" && options),
      env: withTrace(field(options, "env")),
    };
    if (at === 2 && !Array.isArray(args[1])) args[1] = [];
  });
  for (const name of ["exec", "execSync"])
    wrap(childProcess, name, (args) => {
      const command = String(args[0]);
      if (!PURE_COMMANDS.has(command))
        opaque(`${name} ${command.slice(0, 80)}`);
    });
}

function patchThreads(): void {
  const Thread = workerThreads.Worker;
  class TracedThread extends Thread {
    constructor(filename: string | URL, options?: workerThreads.WorkerOptions) {
      if (state.file === "") {
        super(filename, options);
        return;
      }
      const preload = `import(${JSON.stringify(import.meta.url)})`;
      if (options?.eval === true) {
        super(
          `${preload}.then(() => eval(${JSON.stringify(String(filename))}))`,
          options,
        );
        return;
      }
      const href =
        filename instanceof URL
          ? filename.href
          : /^(?:file|data):/.test(filename)
            ? filename
            : pathToFileURL(path.resolve(filename)).href;
      super(`${preload}.then(() => import(${JSON.stringify(href)}))`, {
        ...options,
        eval: true,
      });
    }
  }
  Reflect.set(workerThreads, "Worker", TracedThread);
}

function addonName(filename: string): string {
  const tail = filename.split(`node_modules${path.sep}`).at(-1) ?? filename;
  const [scope = filename, name = ""] = tail.split(path.sep);
  return (scope.startsWith("@") ? `${scope}/${name}` : scope).replace(
    /-(?:darwin|linux|win32|android|freebsd)-.*$/,
    "",
  );
}

type Hook = (target: object, args: Array<unknown>) => void;

async function settled(
  result: Promise<unknown>,
  after: () => void,
): Promise<unknown> {
  try {
    return await result;
  } finally {
    after();
  }
}

function hooked(instance: object, hooks: Record<string, Hook>): object {
  return new Proxy(instance, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      const hook = typeof key === "string" ? hooks[key] : undefined;
      return (...args: Array<unknown>): unknown => {
        const result: unknown = Reflect.apply(value, target, args);
        if (hook == null) return result;
        if (result instanceof Promise)
          return settled(result, () => hook(target, args));
        hook(target, args);
        return result;
      };
    },
  });
}

const bundled: Hook = (bundler) => {
  const getWatchFiles: unknown = Reflect.get(bundler, "getWatchFiles");
  const files: unknown =
    typeof getWatchFiles === "function"
      ? Reflect.apply(getWatchFiles, bundler, [])
      : undefined;
  if (!Array.isArray(files)) {
    opaque("bundler without watch files");
    return;
  }
  for (const file of files) note("read", file);
};

const scanned: Hook = (_scanner, args) => {
  const [changed] = args;
  if (!Array.isArray(changed)) return;
  for (const entry of changed) note("read", field(entry, "file"));
};

function scanner(made: object, options: unknown): object | undefined {
  const sources = field(options, "sources");
  if (!Array.isArray(sources)) return undefined;
  for (const source of sources)
    if (field(source, "negated") !== true) note("tree", field(source, "base"));
  return hooked(made, { scanFiles: scanned });
}

const INSTANCES: Record<
  string,
  (made: object, args: Array<unknown>) => object | undefined
> = {
  "@rolldown/binding BindingBundler": (made) =>
    hooked(made, { generate: bundled, write: bundled }),
  "@tailwindcss/oxide Scanner": (made, args) => scanner(made, args[0]),
};

function guard(table: object, name: string): void {
  for (const key of Object.keys(table)) {
    const value: unknown = Reflect.get(table, key);
    if (typeof value !== "function" || PURE_ADDONS.has(`${name} ${key}`))
      continue;
    const reason = `addon ${name} ${key}`;
    Reflect.set(
      table,
      key,
      new Proxy(value, {
        apply(callee, receiver, list) {
          opaque(reason);
          return Reflect.apply(callee, receiver, list) as unknown;
        },
        construct(callee, list, newTarget) {
          const made = Reflect.construct(callee, list, newTarget) as object;
          const traced = INSTANCES[`${name} ${key}`]?.(made, list);
          if (traced != null) return traced;
          opaque(reason);
          return made;
        },
      }),
    );
  }
}

function patchNetwork(): void {
  if (!Number.isSafeInteger(coordinator)) return;
  wrap(net.Socket.prototype, "connect", (args) => {
    const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
    const port: unknown =
      typeof first === "object" && first != null
        ? Reflect.get(first, "port")
        : first;
    if (port == null || Number(port) !== coordinator) return;
    emit({
      kind: "refused",
      reason: `connected to port ${coordinator}, where this machine's scheduler coordinator listens, so the sandbox denied it: give the test a fixture coordinator through NATIVIUM_SCHEDULER_URL and NATIVIUM_SCHEDULER_TOKEN`,
    });
  });
}

function patchAddons(): void {
  const dlopen = process.dlopen.bind(process);
  process.dlopen = (target: { exports: object }, filename, ...rest) => {
    dlopen(target, filename, ...rest);
    if (inside(filename) != null) {
      note("read", filename);
      return;
    }
    const name = addonName(filename);
    if (name !== "fsevents") guard(target.exports, name);
  };
}

if (directory != null) {
  patchFileSystem(fs, true);
  patchFileSystem(fs.promises, false);
  for (const name of SPAWNS) patchSpawn(name);
  patchFork();
  patchThreads();
  patchNetwork();
  patchAddons();
  module.registerHooks({
    load(url, context, next) {
      note("read", url);
      return next(url, context);
    },
  });
  module.syncBuiltinESMExports();
  const tracer: Tracer = {
    begin(file) {
      state.file = inside(file) ?? "";
      process.env.NATIVIUM_TEST_TRACE_FILE = state.file;
      emit({ kind: "begin" });
    },
    emit,
  };
  Reflect.set(globalThis, Symbol.for("nativium.trace"), tracer);
}
