import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { checkoutAt } from "./depot-tools.ts";
import { writeHermesLicenses } from "./hermes-licenses.ts";
import { cFlags } from "./local-paths.ts";

const VERSION = "260318099.0.9";
export const HERMES_COMMIT = "68272abc6b3079246c1972be443f595be07dde08";
const REPOSITORY = "https://github.com/meta/hermes.git";
const REMOTE = "karger";
const REMOTE_ROOT = ".cache/nativium/hermes-android";
const NDK = "30.0.16248370";
const BUILD = 3;
const CMAKE = "4.1.2";
const JDK = "17.0.21.1+2";
const JOBS = "8";
const SLICES = [
  { platform: "iphoneos", archs: "arm64", target: "15.1" },
  { platform: "iphonesimulator", archs: "x86_64;arm64", target: "15.1" },
  { platform: "macosx", archs: "x86_64;arm64", target: "10.15" },
];

const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(os.homedir(), ".cache", "nativium", "hermes");
const source = path.join(cache, "src");
const builds = path.join(cache, "build");

const INSTALLS: Array<{ stamp: string; files: Array<[string, string]> }> = [
  {
    stamp: "hosts/ios/Frameworks/hermes/KEY",
    files: [
      ["ios/hermesvm.xcframework", "hosts/ios/Frameworks/hermesvm.xcframework"],
      ["ios/include", "hosts/ios/Frameworks/hermes/include"],
      ["LICENSE", "hosts/ios/Frameworks/hermes/LICENSE"],
    ],
  },
  {
    stamp: "hosts/android/hermes/KEY",
    files: [["android/maven", "hosts/android/hermes"]],
  },
  {
    stamp: "packages/cli/hermesc/KEY",
    files: [
      ["macos/bin/hermesc", "packages/cli/hermesc/osx-bin/hermesc"],
      ["linux/hermesc", "packages/cli/hermesc/linux64-bin/hermesc"],
      ["windows-x64/hermesc.exe", "packages/cli/hermesc/win64-bin/hermesc.exe"],
      [
        "windows-arm64/hermesc.exe",
        "packages/cli/hermesc/win-arm64-bin/hermesc.exe",
      ],
    ],
  },
];

const CDP_INSTALL = {
  stamp: "hosts/ios/Frameworks/hermes-cdp/KEY",
  files: [
    [
      "ios/hermesvm.xcframework",
      "hosts/ios/Frameworks/hermes-cdp/hermesvm.xcframework",
    ],
  ] as Array<[string, string]>,
};

const SIMULATOR_FRAMEWORK =
  "hermesvm.xcframework/ios-arm64_x86_64-simulator/hermesvm.framework";

const COMPILERS = [
  {
    name: "linux",
    target: "x86_64-linux-musl",
    system: "Linux",
    processor: "x86_64",
    binary: "hermesc",
    flags: "-D_LARGEFILE64_SOURCE",
    options: {},
  },
  {
    name: "windows-x64",
    target: "x86_64-windows-gnu",
    system: "Windows",
    processor: "AMD64",
    binary: "hermesc.exe",
    flags: "-D_WINDOWS -DWIN32",
    options: {},
  },
  {
    name: "windows-arm64",
    target: "aarch64-windows-gnu",
    system: "Windows",
    processor: "ARM64",
    binary: "hermesc.exe",
    flags: "-D_WINDOWS -DWIN32",
    options: { HERMES_ALLOW_BOOST_CONTEXT: "0" },
  },
];
const BYTECODE = path.join(root, "hermes", "bytecode");
const BYTECODE_HASHES = path.join(root, "hermes", "bytecode.json");
const COMPILE_FLAGS = [
  "-O",
  "-fno-inline",
  "-w",
  "-Xes6-block-scoping",
  "-Xenable-tdz",
  "-Xasync-generators",
  "-emit-binary",
];

const ANDROID_SCRIPT = `
set -euo pipefail
source ~/.local/share/nativium/env.sh
root=~/${REMOTE_ROOT}
src=$root/src
export HERMES_WS_DIR=$src CMAKE_VERSION=${CMAKE}
export CFLAGS="-ffile-prefix-map=$HOME=/home" CXXFLAGS="-ffile-prefix-map=$HOME=/home"
[ -d "$src" ] || git clone -q "$root/hermes.git" "$src"
git -C "$src" fetch -q origin build
git -C "$src" checkout -q -f FETCH_HEAD
rm -rf /tmp/maven-local/com/facebook/hermes "$root/out"
(cd "$src/android" && nice -n 10 ./gradlew --no-daemon --quiet -PVERSION_NAME=${VERSION} -PndkVersion=${NDK} -Porg.gradle.java.installations.paths=$HOME/.local/share/nativium/jdk17/Contents/Home :publishAllPublicationsToMavenTempLocalRepository)
mkdir -p "$root/out"
tar -C /tmp/maven-local -cf "$root/out/maven.tar" com/facebook/hermes
rm -rf /tmp/maven-local/com/facebook/hermes
`;

function run(command: string, args: Array<string>, cwd = root): void {
  execFileSync(command, args, { cwd, stdio: "inherit" });
}

function patches(checkout: string): Array<string> {
  const directory = path.join(checkout, "hermes", "patches");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith(".patch"))
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => path.join(directory, name));
}

export function hermesKey(checkout = root): string {
  const hash = createHash("sha256");
  hash.update(`build ${BUILD}\0ndk ${NDK}\0cmake ${CMAKE}\0jdk ${JDK}\0`);
  for (const { target, flags, options } of COMPILERS)
    hash.update(`${target} ${flags} ${JSON.stringify(options)}\0`);
  for (const file of patches(checkout)) {
    hash.update(path.basename(file));
    hash.update("\0");
    hash.update(readFileSync(file));
  }
  return `${VERSION}-${hash.digest("hex").slice(0, 12)}`;
}

export function cdpKey(checkout = root): string {
  return `${hermesKey(checkout)}-cdp`;
}

function artifacts(): string {
  return path.join(cache, hermesKey());
}

function copyInstall(
  checkout: string,
  out: string,
  key: string,
  { stamp, files }: { stamp: string; files: Array<[string, string]> },
): void {
  const stampPath = path.join(checkout, stamp);
  if (existsSync(stampPath) && readFileSync(stampPath, "utf8") === key) return;
  for (const [from, to] of files) {
    const target = path.join(checkout, to);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(out, from), target, { recursive: true });
  }
  writeFileSync(stampPath, key);
}

export function installHermes(checkout = root, directory = cache): void {
  const key = hermesKey(checkout);
  const out = path.join(directory, key);
  for (const install of INSTALLS) {
    const stampPath = path.join(checkout, install.stamp);
    if (existsSync(stampPath) && readFileSync(stampPath, "utf8") === key)
      continue;
    if (!existsSync(path.join(out, "DONE")))
      throw new Error(`Hermes ${key} isn't built yet; run pnpm hermes`);
    copyInstall(checkout, out, key, install);
  }
  const cdp = path.join(directory, cdpKey(checkout));
  if (existsSync(path.join(cdp, "DONE")))
    copyInstall(checkout, cdp, cdpKey(checkout), CDP_INSTALL);
}

const KEY = /^\d+\.\d+\.\d+-[0-9a-f]{12}(?:-cdp)?$/;
export const DEVICE_SYMBOLS = "ios/hermesvm.framework.dSYM";
const KEPT = 3;
const UNFINISHED_AGE = 24 * 60 * 60 * 1000;

function worktrees(): Array<string> {
  const listing = execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  });
  return [...listing.matchAll(/^worktree (.+)$/gm)].map(
    ([, checkout = ""]) => checkout,
  );
}

function keysInUse(): Set<string> {
  const keys = new Set<string>();
  for (const checkout of worktrees()) {
    if (!existsSync(checkout)) continue;
    keys.add(hermesKey(checkout));
    keys.add(cdpKey(checkout));
    for (const { stamp } of [...INSTALLS, CDP_INSTALL]) {
      const stampPath = path.join(checkout, stamp);
      if (existsSync(stampPath)) keys.add(readFileSync(stampPath, "utf8"));
    }
  }
  return keys;
}

export function pruneHermes(
  directory: string,
  used: ReadonlySet<string>,
  kept = KEPT,
  now = Date.now(),
): Array<string> {
  if (!existsSync(directory)) return [];
  const finished: Array<{ key: string; time: number }> = [];
  const removed: Array<string> = [];
  for (const key of readdirSync(directory)) {
    if (!KEY.test(key) || used.has(key)) continue;
    const done = statSync(path.join(directory, key, "DONE"), {
      throwIfNoEntry: false,
    });
    if (done != null) finished.push({ key, time: done.mtimeMs });
    else if (now - statSync(path.join(directory, key)).mtimeMs > UNFINISHED_AGE)
      removed.push(key);
  }
  finished.sort((a, b) => b.time - a.time);
  for (const { key } of finished.slice(0, kept))
    rmSync(path.join(directory, key, DEVICE_SYMBOLS), {
      recursive: true,
      force: true,
    });
  for (const { key } of finished.slice(kept)) removed.push(key);
  for (const key of removed)
    rmSync(path.join(directory, key), { recursive: true, force: true });
  return removed.toSorted((a, b) => a.localeCompare(b));
}

function prepareSource(): void {
  checkoutAt(source, REPOSITORY, HERMES_COMMIT);
  const list = patches(root);
  if (list.length > 0)
    execFileSync("git", ["am", "--quiet", "--keep-cr", ...list], {
      cwd: source,
      stdio: "inherit",
      env: {
        ...process.env,
        GIT_COMMITTER_NAME: "Nativium",
        GIT_COMMITTER_EMAIL: "hermes@nativium.dev",
      },
    });
}

function cmake(build: string, options: Record<string, string>): void {
  run("cmake", [
    "-S",
    source,
    "-B",
    build,
    "-G",
    "Ninja",
    "-Wno-dev",
    "--log-level=ERROR",
    ...Object.entries(options).map(([name, value]) => `-D${name}=${value}`),
  ]);
}

function buildCompilers(out: string): void {
  const support = path.join(source, "external", "llvh", "lib", "Support");
  for (const {
    name,
    target,
    system,
    processor,
    binary,
    flags,
    options,
  } of COMPILERS) {
    const build = path.join(builds, name);
    const tools = path.join(builds, `${name}-tools`);
    mkdirSync(tools, { recursive: true });
    for (const [tool, command] of [
      ["cc", `cc -target ${target} ${flags}`],
      ["c++", `c++ -target ${target} ${flags} -I${support}`],
      ["ar", "ar"],
      ["ranlib", "ranlib"],
      ["rc", "rc"],
    ] as const)
      writeFileSync(
        path.join(tools, tool),
        `#!/bin/sh\nexec zig ${command} "$@"\n`,
        { mode: 0o755 },
      );
    const linked: Array<string> = [];
    if (system === "Windows") {
      const atomic = path.join(tools, "atomic.obj");
      run(path.join(tools, "c++"), [
        "-O2",
        "-c",
        path.join(root, "hermes", "windows", "atomic.cpp"),
        "-o",
        atomic,
      ]);
      linked.push(atomic);
    }
    cmake(build, {
      CMAKE_SYSTEM_NAME: system,
      CMAKE_SYSTEM_PROCESSOR: processor,
      CMAKE_C_COMPILER: path.join(tools, "cc"),
      CMAKE_CXX_COMPILER: path.join(tools, "c++"),
      CMAKE_AR: path.join(tools, "ar"),
      CMAKE_RANLIB: path.join(tools, "ranlib"),
      CMAKE_RC_COMPILER: path.join(tools, "rc"),
      CMAKE_BUILD_TYPE: "Release",
      CMAKE_EXE_LINKER_FLAGS: ["-static", "-s", ...linked].join(" "),
      HERMES_STATIC_LINK: "ON",
      HERMES_UNICODE_LITE: "ON",
      HERMES_ENABLE_INTL: "OFF",
      HERMES_ENABLE_TEST_SUITE: "OFF",
      ...options,
    });
    run("cmake", ["--build", build, "--target", "hermesc", "-j", JOBS]);
    rmSync(path.join(out, name), { recursive: true, force: true });
    mkdirSync(path.join(out, name), { recursive: true });
    cpSync(path.join(build, "bin", binary), path.join(out, name, binary));
  }
}

function bytecodeHashes(hermesc: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-bytecode-"));
  try {
    const names = readdirSync(BYTECODE).toSorted((a, b) => a.localeCompare(b));
    for (const name of names) {
      cpSync(path.join(BYTECODE, name), path.join(scratch, name));
      execFileSync(hermesc, [...COMPILE_FLAGS, "-out=out.hbc", name], {
        cwd: scratch,
        stdio: "inherit",
      });
      hashes[name] = createHash("sha256")
        .update(readFileSync(path.join(scratch, "out.hbc")))
        .digest("hex");
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return hashes;
}

function checkBytecode(hermesc: string): void {
  const expected = JSON.parse(readFileSync(BYTECODE_HASHES, "utf8")) as {
    key: string;
    hashes: Record<string, string>;
  };
  if (expected.key !== hermesKey())
    throw new Error(
      `${path.relative(root, BYTECODE_HASHES)} is for Hermes ${expected.key}, not ${hermesKey()}; run pnpm hermes on a Mac`,
    );
  const actual = bytecodeHashes(hermesc);
  for (const [name, hash] of Object.entries(expected.hashes))
    if (actual[name] !== hash)
      throw new Error(
        `${hermesc} compiles ${name} to other bytecode than the Mac's hermesc`,
      );
  process.stdout.write(
    `${hermesc} matches the Mac's bytecode for ${Object.keys(expected.hashes).length} files\n`,
  );
}

function hostCompilers(): string {
  const host = path.join(builds, "host");
  cmake(host, {
    JSI_DIR: path.join(source, "API", "jsi"),
    CMAKE_BUILD_TYPE: "Release",
  });
  run("cmake", ["--build", host, "--target", "hermesc", "-j", JOBS]);
  return host;
}

function appleSlice(
  host: string,
  { platform, archs, target }: (typeof SLICES)[number],
  isDebugger: boolean,
): string {
  const build = path.join(builds, isDebugger ? `${platform}-cdp` : platform);
  cmake(build, {
    HERMES_APPLE_TARGET_PLATFORM: platform,
    CMAKE_OSX_ARCHITECTURES: archs,
    CMAKE_OSX_DEPLOYMENT_TARGET: target,
    HERMES_ENABLE_DEBUGGER: String(isDebugger),
    HERMES_ENABLE_INTL: "true",
    HERMES_ENABLE_LIBFUZZER: "false",
    HERMES_ENABLE_FUZZILLI: "false",
    HERMES_ENABLE_TEST_SUITE: "false",
    HERMES_ENABLE_BITCODE: "false",
    HERMES_BUILD_APPLE_FRAMEWORK: "true",
    HERMES_BUILD_SHARED_JSI: "false",
    CMAKE_CXX_FLAGS: "-gdwarf",
    CMAKE_C_FLAGS: "-gdwarf",
    IMPORT_HOST_COMPILERS: path.join(host, "ImportHostCompilers.cmake"),
    JSI_DIR: path.join(source, "API", "jsi"),
    HERMES_RELEASE_VERSION: VERSION,
    CMAKE_BUILD_TYPE: "MinSizeRel",
  });
  return build;
}

function iosFramework(out: string, device: string, simulator: string): void {
  rmSync(path.join(out, "ios"), { recursive: true, force: true });
  const framework = path.join(out, "ios", "device", "hermesvm.framework");
  cpSync(path.join(builds, device, "lib", "hermesvm.framework"), framework, {
    recursive: true,
    verbatimSymlinks: true,
  });
  run("dsymutil", [
    path.join(framework, "hermesvm"),
    "-o",
    path.join(out, DEVICE_SYMBOLS),
  ]);
  run("strip", ["-x", path.join(framework, "hermesvm")]);
  run("xcodebuild", [
    "-create-xcframework",
    "-framework",
    framework,
    "-framework",
    path.join(builds, simulator, "lib", "hermesvm.framework"),
    "-output",
    path.join(out, "ios", "hermesvm.xcframework"),
  ]);
  rmSync(path.dirname(framework), { recursive: true, force: true });
  run("strip", ["-S", path.join(out, "ios", SIMULATOR_FRAMEWORK, "hermesvm")]);
}

export function sharedHosts(home = os.homedir()): Array<string> {
  let android = "";
  try {
    android =
      (
        JSON.parse(
          readFileSync(
            path.join(home, ".config", "nativium", "emulators.json"),
            "utf8",
          ),
        ) as { host?: string }
      ).host ?? "";
  } catch {}
  return [REMOTE, ...(android === "" || android === REMOTE ? [] : [android])];
}

function share(out: string): void {
  const remote = `.cache/nativium/hermes/${path.basename(out)}`;
  for (const host of sharedHosts()) {
    run("ssh", [host, `mkdir -p ~/${remote}`]);
    run("rsync", ["-a", "--exclude", "DONE", `${out}/`, `${host}:${remote}/`]);
    run("scp", ["-q", path.join(out, "DONE"), `${host}:${remote}/DONE`]);
  }
}

function buildCdp(): void {
  const out = path.join(cache, cdpKey());
  if (existsSync(path.join(out, "DONE"))) {
    share(out);
    return;
  }
  prepareSource();
  const host = hostCompilers();
  for (const slice of SLICES) {
    if (slice.platform === "macosx") continue;
    const build = appleSlice(host, slice, true);
    run("cmake", ["--build", build, "--target", "hermesvm", "-j", JOBS]);
  }
  iosFramework(out, "iphoneos-cdp", "iphonesimulator-cdp");
  writeFileSync(path.join(out, "DONE"), `${cdpKey()}\n`);
  share(out);
}

function buildApple(out: string): void {
  const host = hostCompilers();
  for (const slice of SLICES) {
    const build = appleSlice(host, slice, false);
    const targets =
      slice.platform === "macosx"
        ? ["hermesvm", "hermesc", "hermes"]
        : ["hermesvm"];
    run("cmake", ["--build", build, "--target", ...targets, "-j", JOBS]);
  }

  rmSync(path.join(out, "macos"), { recursive: true, force: true });
  iosFramework(out, "iphoneos", "iphonesimulator");
  const include = path.join(out, "ios", "include");
  for (const [from, to] of [
    ["public/hermes/Public", "hermes/Public"],
    ["API/hermes", "hermes"],
    ["API/hermes/cdp", "hermes/cdp"],
    ["API/jsi/jsi", "jsi"],
  ] as const) {
    mkdirSync(path.join(include, to), { recursive: true });
    const headers = readdirSync(path.join(source, from)).filter((name) =>
      name.endsWith(".h"),
    );
    for (const name of headers)
      cpSync(path.join(source, from, name), path.join(include, to, name));
  }
  const macos = path.join(out, "macos");
  mkdirSync(path.join(macos, "bin"), { recursive: true });
  cpSync(
    path.join(builds, "macosx", "lib", "hermesvm.framework"),
    path.join(macos, "hermesvm.framework"),
    { recursive: true, verbatimSymlinks: true },
  );
  for (const tool of ["hermesc", "hermes"])
    cpSync(
      path.join(builds, "macosx", "bin", tool),
      path.join(macos, "bin", tool),
    );
  run("strip", [
    "-S",
    path.join(macos, "hermesvm.framework", "Versions", "1", "hermesvm"),
    path.join(macos, "bin", "hermesc"),
    path.join(macos, "bin", "hermes"),
  ]);
}

function ssh(args: Array<string>, input?: string): void {
  execFileSync("ssh", [REMOTE, ...args], {
    input,
    stdio: [input == null ? "ignore" : "pipe", "inherit", "inherit"],
  });
}

async function startRemote(out: string): Promise<void> {
  ssh(
    [
      `mkdir -p ~/${REMOTE_ROOT} && git init --quiet --bare ~/${REMOTE_ROOT}/hermes.git && git -C ~/${REMOTE_ROOT}/hermes.git config receive.shallowUpdate true && cat > ~/${REMOTE_ROOT}/build.sh`,
    ],
    ANDROID_SCRIPT,
  );
  run(
    "git",
    [
      "push",
      "--quiet",
      "--force",
      `${REMOTE}:${REMOTE_ROOT}/hermes.git`,
      "HEAD:refs/heads/build",
    ],
    source,
  );
  mkdirSync(out, { recursive: true });
  const log = path.join(out, "remote.log");
  const descriptor = openSync(log, "w");
  const child = spawn("ssh", [REMOTE, "bash", `${REMOTE_ROOT}/build.sh`], {
    stdio: ["ignore", descriptor, descriptor],
  });
  return new Promise((resolve, reject) => {
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`the ${REMOTE} build failed; see ${log}`));
    });
  });
}

function buildAndroid(out: string): void {
  const published = "/tmp/maven-local/com/facebook/hermes";
  rmSync(published, { recursive: true, force: true });
  execFileSync(
    "./gradlew",
    [
      "--no-daemon",
      "--quiet",
      `-PVERSION_NAME=${VERSION}`,
      `-PndkVersion=${NDK}`,
      ":publishAllPublicationsToMavenTempLocalRepository",
    ],
    {
      cwd: path.join(source, "android"),
      stdio: "inherit",
      env: {
        ...process.env,
        ...cFlags(),
        HERMES_WS_DIR: source,
        CMAKE_VERSION: CMAKE,
      },
    },
  );
  const maven = path.join(out, "android", "maven");
  rmSync(maven, { recursive: true, force: true });
  cpSync(published, path.join(maven, "com", "facebook", "hermes"), {
    recursive: true,
  });
  rmSync(published, { recursive: true, force: true });
}

function collectRemote(out: string): void {
  const android = path.join(out, "android", "maven");
  rmSync(android, { recursive: true, force: true });
  mkdirSync(android, { recursive: true });
  run("scp", ["-q", `${REMOTE}:${REMOTE_ROOT}/out/maven.tar`, out]);
  run("tar", ["-xf", path.join(out, "maven.tar"), "-C", android]);
  rmSync(path.join(out, "maven.tar"));
  ssh([`rm -rf ~/${REMOTE_ROOT}/out`]);
}

async function build(): Promise<void> {
  const out = artifacts();
  if (existsSync(path.join(out, "DONE"))) {
    share(out);
    return;
  }
  prepareSource();
  writeHermesLicenses(source, HERMES_COMMIT);
  const android = startRemote(out);
  try {
    buildApple(out);
    buildCompilers(out);
  } finally {
    await android;
  }
  collectRemote(out);
  cpSync(path.join(source, "LICENSE"), path.join(out, "LICENSE"));
  writeFileSync(
    BYTECODE_HASHES,
    `${JSON.stringify({ key: hermesKey(), hashes: bytecodeHashes(path.join(out, "macos", "bin", "hermesc")) }, null, 2)}\n`,
  );
  writeFileSync(path.join(out, "DONE"), `${hermesKey()}\n`);
  share(out);
}

function installAndPrune(): void {
  installHermes();
  const removed = pruneHermes(cache, keysInUse());
  if (removed.length > 0)
    process.stdout.write(
      `Removed stale Hermes builds: ${removed.join(", ")}\n`,
    );
}

if (import.meta.main) {
  const command = process.argv[2];
  switch (command) {
    case "check": {
      checkBytecode(path.resolve(process.argv[3] ?? ""));
      break;
    }
    case "compilers": {
      prepareSource();
      buildCompilers(artifacts());
      break;
    }
    case "android": {
      prepareSource();
      buildAndroid(artifacts());
      break;
    }
    case "licenses": {
      prepareSource();
      writeHermesLicenses(source, HERMES_COMMIT);
      break;
    }
    case "cdp": {
      buildCdp();
      installAndPrune();
      break;
    }
    case "install": {
      if (process.argv[3] === "--prune") installAndPrune();
      else installHermes();
      break;
    }
    default: {
      if (command == null) {
        await build();
        installAndPrune();
        process.stdout.write(`Hermes ${hermesKey()}: ${artifacts()}\n`);
      } else
        throw new Error(
          `unknown command ${command}; run scripts/hermes.ts to build, or scripts/hermes.ts install [--prune], cdp, compilers, android, licenses, or check <hermesc>`,
        );
    }
  }
}
