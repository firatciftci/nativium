import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { buildTools } from "./host-versions.ts";
import { pickAudits, reasonsOf } from "./test-schedule.ts";
import {
  digest,
  fingerprints,
  keep,
  markUsed,
  openStore,
  SCHEDULER_INPUTS,
  TOOLING,
  treeHash,
} from "./test-store.ts";

const FILE = "test/a.test.ts";
const GLOBAL = ["env:platform", "env:declared", "read:pnpm-lock.yaml"];

function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-store-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

const BASE = {
  "pnpm-lock.yaml": "lock",
  [FILE]: "test",
  "src/module.ts": "export const a = 1;",
  "fixtures/one.txt": "one",
  "tools/test-environment.json": JSON.stringify({
    declared: ["NATIVIUM_PLANTED"],
    passed: ["NATIVIUM_RUN"],
  }),
};
const KEYS = [
  ...GLOBAL,
  `read:${FILE}`,
  "read:src/module.ts",
  "tree:fixtures",
  "read:fixtures",
];

function printAfter(change: (root: string) => void): string {
  const root = checkout(BASE);
  change(root);
  return treeHash(root, ["fixtures"]);
}

function written(files: Record<string, string>): string {
  return printAfter((root) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(root, "fixtures", name), text);
  });
}

function linked(target: string): string {
  return printAfter((root) => {
    symlinkSync(target, path.join(root, "fixtures", "link"));
  });
}

function opened(store: string, fingerprint: (key: string) => string) {
  const found = openStore(store, fingerprint);
  return {
    ...found,
    record(file: string, keys: Array<string>, ms: number): boolean {
      const entry = found.entryOf(file, keys, ms);
      if (entry != null) keep(store, entry);
      return entry != null;
    },
  };
}

const saved = Object.fromEntries(
  ["DEVELOPER_DIR", "NATIVIUM_SCHEDULER_PLANT", "PATH"].map((name) => [
    name,
    process.env[name],
  ]),
);
const XCODE = "Applications/Xcode.app/Contents";
const TOOLS = "Library/Developer/CommandLineTools";
const RECEIPT =
  "Library/Apple/System/Library/Receipts/com.apple.pkg.CLTools_Executables.plist";
const SYSTEM = "System/Library/CoreServices/SystemVersion.plist";
const CRYPTEX = `System/Cryptexes/OS/${SYSTEM}`;

afterEach(() => {
  for (const [name, value] of Object.entries(saved))
    if (value == null) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
});

function plist(key: string, value: string): string {
  return `<plist version="1.0">
<dict>
	<key>BuildVersion</key>
	<string>2</string>
	<key>${key}</key>
	<string>${value}</string>
</dict>
</plist>
`;
}

const MAC = {
  [`${XCODE}/version.plist`]: plist("ProductBuildVersion", "27C47"),
  "Applications/Beta.app/Contents/version.plist": plist(
    "ProductBuildVersion",
    "27D5",
  ),
  [RECEIPT]: plist("PackageVersion", "27.3.0.0.1"),
  [SYSTEM]: plist("ProductBuildVersion", "26C62"),
  [CRYPTEX]: plist("ProductBuildVersion", "26C62"),
};

function mac(files: Record<string, string>, selected: string): string {
  const prefix = mkdtempSync(path.join(os.tmpdir(), "nativium-mac-"));
  for (const folder of [
    `${XCODE}/Developer`,
    "Applications/Beta.app/Contents/Developer",
    TOOLS,
    "var/db",
  ])
    mkdirSync(path.join(prefix, folder), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(prefix, name)), { recursive: true });
    writeFileSync(path.join(prefix, name), text);
  }
  symlinkSync(`/${selected}`, path.join(prefix, "var/db/xcode_select_link"));
  return prefix;
}

function isReusedOn(before: string, after: string): boolean {
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
  const on = (prefix: string) =>
    opened(
      store,
      fingerprints(checkout(BASE), {}, { platform: "darwin", prefix }),
    );
  expect(on(before).record(FILE, KEYS, 1)).toBe(true);
  expect(on(before).find(FILE).hit).toBeDefined();
  return on(after).find(FILE).hit != null;
}

function compilers(cc: string, cxx: string): string {
  const bin = mkdtempSync(path.join(os.tmpdir(), "nativium-compilers-"));
  for (const [name, version] of [
    ["cc", cc],
    ["c++", cxx],
  ] as const) {
    writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\necho "${name} (GCC) ${version}"\n`,
    );
    chmodSync(path.join(bin, name), 0o755);
  }
  return bin;
}

function withCompilers<T>(bin: string, use: () => T): T {
  process.env.PATH = `${bin}${path.delimiter}${saved.PATH ?? ""}`;
  try {
    return use();
  } finally {
    process.env.PATH = saved.PATH;
  }
}

function storeFor(root: string, store: string, provided = {}) {
  return opened(store, fingerprints(root, provided));
}

function wholeEnvironment(extra: Record<string, string>): string {
  const saved = { ...process.env };
  Object.assign(process.env, extra);
  try {
    return fingerprints(checkout(BASE), {})("env:declared");
  } finally {
    for (const name of Object.keys(extra))
      if (saved[name] == null) Reflect.deleteProperty(process.env, name);
      else process.env[name] = saved[name];
  }
}

function isKept(isMarked: boolean): boolean {
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
  const root = checkout({ ...BASE, "src/module.ts": "reused" });
  const add = (from: string, ageSeconds: number) => {
    const entry = openStore(store, fingerprints(from, {})).entryOf(
      FILE,
      KEYS,
      1,
    );
    if (entry == null) throw new Error("no entry");
    keep(store, entry);
    const at = Date.now() / 1000 - ageSeconds;
    utimesSync(path.join(store, "v4", digest(FILE), entry.name), at, at);
  };
  add(root, 1000);
  for (let index = 0; index < 15; index++)
    add(checkout({ ...BASE, "src/module.ts": String(index) }), 900 - index);
  const { hit } = storeFor(root, store).find(FILE);
  if (hit == null) throw new Error("no hit");
  if (isMarked) markUsed(store, { file: FILE, name: hit.name });
  add(checkout({ ...BASE, "src/module.ts": "last" }), 0);
  return storeFor(root, store).find(FILE).hit != null;
}

describe("the shared test result store", () => {
  it("fingerprints a file or folder outside the checkout that it may not read, unlike a readable one, without throwing", () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), "nativium-outside-"));
    const folder = path.join(outside, "settings");
    mkdirSync(folder);
    writeFileSync(path.join(folder, "emulators.json"), "{}");
    const keys = [
      `read:${path.join(folder, "emulators.json")}`,
      `tree:${folder}`,
    ];
    const readable = keys.map((key) => fingerprints(checkout(BASE), {})(key));
    chmodSync(folder, 0o000);
    try {
      const denied = keys.map((key) => fingerprints(checkout(BASE), {})(key));
      expect(denied).toHaveLength(2);
      for (const [index, print] of denied.entries())
        expect(print).not.toBe(readable[index]);
    } finally {
      chmodSync(folder, 0o700);
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("reuses a result recorded in another checkout with the same inputs", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    expect(storeFor(checkout(BASE), store).record(FILE, KEYS, 1200)).toBe(true);
    expect(storeFor(checkout(BASE), store).find(FILE)).toMatchObject({
      hit: {
        file: FILE,
        keys: KEYS.toSorted((left, right) => left.localeCompare(right)),
        ms: 1200,
      },
      ms: 1200,
    });
  });

  it.each([
    [
      "a module's source",
      { "src/module.ts": "export const a = 2;" },
      ["read:src/module.ts"],
    ],
    ["a file the test read", { "fixtures/one.txt": "uno" }, ["tree:fixtures"]],
    [
      "a file added to a folder the test listed",
      { "fixtures/two.txt": "two" },
      ["read:fixtures", "tree:fixtures"],
    ],
    ["the lockfile", { "pnpm-lock.yaml": "lock 2" }, ["read:pnpm-lock.yaml"]],
  ])(
    "reruns a test when %s changes, and names every key that differs",
    (_, change, why) => {
      const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
      storeFor(checkout(BASE), store).record(FILE, KEYS, 1);
      const found = storeFor(checkout({ ...BASE, ...change }), store).find(
        FILE,
      );
      expect(found.hit).toBeUndefined();
      expect(reasonsOf(found.misses, found.ms)).toEqual(why);
    },
  );

  it("names the inputs that differ from the result closest to this tree, not the newest result's first difference", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    const tree = {
      ...BASE,
      "package.json": "{}",
      "src/renderer.ts": "export const r = 1;",
    };
    const keys = [...KEYS, "read:package.json", "read:src/renderer.ts"];
    storeFor(checkout(tree), store).record(FILE, keys, 1);
    const folder = path.join(store, "v4", digest(FILE));
    const [closest = ""] = readdirSync(folder);
    const past = new Date(Date.now() - 3_600_000);
    utimesSync(path.join(folder, closest), past, past);
    storeFor(
      checkout({
        ...tree,
        "package.json": '{"name":"other"}',
        "src/module.ts": "export const a = 3;",
      }),
      store,
    ).record(FILE, keys, 1);
    const found = storeFor(
      checkout({ ...tree, "src/renderer.ts": "export const r = 2;" }),
      store,
    ).find(FILE);
    expect(found.hit).toBeUndefined();
    expect(found.misses).toEqual([
      ["read:package.json", "read:src/module.ts", "read:src/renderer.ts"],
      ["read:src/renderer.ts"],
    ]);
    expect(reasonsOf(found.misses, found.ms)).toEqual(["read:src/renderer.ts"]);
    expect(reasonsOf([], undefined)).toEqual(["no result yet"]);
    expect(reasonsOf([[]], 5)).toEqual(["no recorded fingerprints"]);
  });

  it("reruns a test when a file it read stops existing", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    storeFor(checkout(BASE), store).record(FILE, KEYS, 1);
    const root = checkout(BASE);
    rmSync(path.join(root, "src/module.ts"));
    expect(storeFor(root, store).find(FILE).hit).toBeUndefined();
  });

  it("reruns a test when a file is deleted and not staged below a folder it walked, in the sources of the binding it loads, or in the scheduler's own code", () => {
    const files = {
      ...BASE,
      "fixtures/deep/two.txt": "two",
      "crates/node/npm/darwin-arm64/nativium.node": "addon",
      "crates/core/src/layout.rs": "fn layout() {}",
      "scripts/scheduler/jobs.ts": "export {};",
    };
    for (const [key, file] of [
      ["tree:fixtures", "fixtures/deep/two.txt"],
      [
        "read:crates/node/npm/darwin-arm64/nativium.node",
        "crates/core/src/layout.rs",
      ],
      [TOOLING, "scripts/scheduler/jobs.ts"],
    ] as const) {
      const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
      const keys = [...GLOBAL, `read:${FILE}`, key];
      storeFor(checkout(files), store).record(FILE, keys, 1);
      const root = checkout(files);
      expect(storeFor(root, store).find(FILE).hit).toBeDefined();
      rmSync(path.join(root, file));
      expect(storeFor(root, store).find(FILE).hit, file).toBeUndefined();
    }
  });

  it("tells apart unstaged changes that a hash of names and contents alone would confuse", () => {
    const prints = [
      printAfter(() => {}),
      printAfter((root) => {
        rmSync(path.join(root, "fixtures/one.txt"));
      }),
      written({ "one.txt": "deleted" }),
      written({ p: "", q: "1" }),
      written({ p: "q1" }),
      linked("one.txt"),
      linked("absent.txt"),
      written({ link: "one.txt" }),
      written({ "a\nb": "1" }),
      written({ "a\nb": "2" }),
      printAfter((root) => {
        chmodSync(path.join(root, "fixtures/one.txt"), 0o755);
      }),
    ];
    expect(new Set(prints).size).toBe(prints.length);
    expect(written({ p: "", q: "1" })).toBe(prints[3]);
  });

  it("reruns a test that loads the GPU addon or the WebRTC library when the WebRTC sources it dlopens change", () => {
    const native = {
      ...BASE,
      "crates/node/npm/darwin-arm64/nativium-gpu.node": "addon",
      "crates/node/npm/darwin-arm64/libnativium_webrtc.dylib": "library",
      "crates/webrtc/cpp/engine.cpp": "int engine;",
      "scripts/webrtc/unit.ts": "export {};",
    };
    for (const artifact of ["nativium-gpu.node", "libnativium_webrtc.dylib"]) {
      const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
      const keys = [...KEYS, `read:crates/node/npm/darwin-arm64/${artifact}`];
      storeFor(checkout(native), store).record(FILE, keys, 1);
      expect(storeFor(checkout(native), store).find(FILE).hit).toBeDefined();
      for (const [file, text] of [
        ["crates/webrtc/cpp/engine.cpp", "int engine = 1;"],
        ["scripts/webrtc/unit.ts", "export const unit = 1;"],
      ] as const)
        expect(
          storeFor(checkout({ ...native, [file]: text }), store).find(FILE).hit,
          `${artifact} after ${file} changed`,
        ).toBeUndefined();
    }
  });

  it.each([
    [
      "the selected Xcode",
      `${XCODE}/Developer`,
      undefined,
      `${XCODE}/version.plist`,
      "ProductBuildVersion",
    ],
    [
      "the Xcode DEVELOPER_DIR names by its app",
      `${XCODE}/Developer`,
      "/Applications/Beta.app",
      "Applications/Beta.app/Contents/version.plist",
      "ProductBuildVersion",
    ],
    [
      "the Xcode DEVELOPER_DIR names by its developer folder",
      TOOLS,
      "/Applications/Beta.app/Contents/Developer",
      "Applications/Beta.app/Contents/version.plist",
      "ProductBuildVersion",
    ],
    ["the command line tools", TOOLS, undefined, RECEIPT, "PackageVersion"],
  ])(
    "reruns a test on a Mac after an update of %s in place, and the control unkeyed-xcode reuses the pass from before",
    (_, selected, named, file, key) => {
      if (named == null) Reflect.deleteProperty(process.env, "DEVELOPER_DIR");
      else process.env.DEVELOPER_DIR = named;
      const before = mac(MAC, selected);
      const after = mac({ ...MAC, [file]: plist(key, "28A1") }, selected);
      expect(isReusedOn(before, mac(MAC, selected))).toBe(true);
      expect(isReusedOn(before, after)).toBe(false);
      process.env.NATIVIUM_SCHEDULER_PLANT = "unkeyed-xcode";
      expect(isReusedOn(before, after)).toBe(true);
    },
  );

  it("reruns a test on a Mac when another Xcode is selected, and keeps its passes when only an Xcode that isn't in use changes", () => {
    Reflect.deleteProperty(process.env, "DEVELOPER_DIR");
    const before = mac(MAC, `${XCODE}/Developer`);
    expect(
      isReusedOn(before, mac(MAC, "Applications/Beta.app/Contents/Developer")),
    ).toBe(false);
    expect(isReusedOn(before, mac(MAC, TOOLS))).toBe(false);
    expect(
      isReusedOn(
        before,
        mac(
          {
            ...MAC,
            "Applications/Beta.app/Contents/version.plist": plist(
              "ProductBuildVersion",
              "28A1",
            ),
          },
          `${XCODE}/Developer`,
        ),
      ),
    ).toBe(true);
  });

  it.each([
    ["macOS", SYSTEM],
    ["macOS's separately updated system files", CRYPTEX],
  ])(
    "reruns a test on a Mac after an update of %s, and the control unkeyed-macos reuses the pass from before",
    (_, file) => {
      Reflect.deleteProperty(process.env, "DEVELOPER_DIR");
      const before = mac(MAC, `${XCODE}/Developer`);
      const after = mac(
        { ...MAC, [file]: plist("ProductBuildVersion", "26C70") },
        `${XCODE}/Developer`,
      );
      expect(isReusedOn(before, after)).toBe(false);
      process.env.NATIVIUM_SCHEDULER_PLANT = "unkeyed-macos";
      expect(isReusedOn(before, after)).toBe(true);
    },
  );

  it.each([
    ["Xcode's", `${XCODE}/version.plist`],
    ["macOS's", SYSTEM],
  ])(
    "records and reuses nothing on a Mac while %s build can't be read, names the file, and the control unread-as-constant does both",
    (_, file) => {
      Reflect.deleteProperty(process.env, "DEVELOPER_DIR");
      const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
      const on = (files: Record<string, string>) =>
        opened(
          store,
          fingerprints(
            checkout(BASE),
            {},
            { platform: "darwin", prefix: mac(files, `${XCODE}/Developer`) },
          ),
        );
      const unread = { ...MAC, [file]: "<plist></plist>" };
      expect(on(MAC).record(FILE, KEYS, 1)).toBe(true);
      const reopened = on(unread);
      expect(reopened.find(FILE).hit).toBeUndefined();
      expect(reopened.record(FILE, KEYS, 1)).toBe(false);
      expect([...reopened.unread]).toEqual([
        expect.stringContaining(`${file} names no ProductBuildVersion`),
      ]);
      expect(on(unread).find(FILE).hit).toBeUndefined();
      process.env.NATIVIUM_SCHEDULER_PLANT = "unread-as-constant";
      expect(on(unread).record(FILE, KEYS, 1)).toBe(true);
      expect(on(unread).find(FILE).hit).toBeDefined();
    },
  );

  it.each([
    ["C", "16.2.1-4", "16.2.1-3"],
    ["C++", "16.2.1-3", "16.2.1-4"],
  ])(
    "reruns a test that loads the Node binding when the %s compiler that builds it is updated, keeps one that doesn't, and the control unkeyed-compiler reuses both",
    (_, cc, cxx) => {
      const tree = {
        ...BASE,
        "crates/node/npm/linux-x64-gnu/nativium.node": "addon",
      };
      const keys = [
        ...KEYS,
        "read:crates/node/npm/linux-x64-gnu/nativium.node",
      ];
      const old = compilers("16.2.1-3", "16.2.1-3");
      const now = compilers(cc, cxx);
      const isReused = (named: Array<string>, bin: string): boolean => {
        const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
        const print = (from: string) => {
          const fingerprint = fingerprints(checkout(tree), {});
          withCompilers(from, () =>
            named.map((key) =>
              key === "env:declared" ? "" : fingerprint(key),
            ),
          );
          return opened(store, (key) =>
            key === "env:declared" ? "same" : fingerprint(key),
          );
        };
        expect(print(old).record(FILE, named, 1)).toBe(true);
        return print(bin).find(FILE).hit != null;
      };
      expect(isReused(keys, compilers("16.2.1-3", "16.2.1-3"))).toBe(true);
      expect(isReused(keys, now)).toBe(false);
      expect(isReused(KEYS, now)).toBe(true);
      process.env.NATIVIUM_SCHEDULER_PLANT = "unkeyed-compiler";
      expect(isReused(keys, now)).toBe(true);
    },
  );

  it("names Xcode's build beside the compiler's version on a Mac, since an update can bring another SDK with the same compiler", () => {
    Reflect.deleteProperty(process.env, "DEVELOPER_DIR");
    const prefix = mac(MAC, `${XCODE}/Developer`);
    const named = withCompilers(compilers("21.0.0", "21.0.0"), () =>
      buildTools({ platform: "darwin", prefix }),
    );
    expect(named).toContain("cc (GCC) 21.0.0");
    expect(named).toContain("c++ (GCC) 21.0.0");
    expect(named).toContain("27C47");
  });

  it("reuses a scheduler test's result when a script or root file outside the scheduler's inputs changes, and reruns it when the scheduler's code, a script it uses, or package.json does", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    const keys = [...KEYS, TOOLING];
    const files = {
      ...BASE,
      "eslint.config.js": "lint",
      "package.json": "{}",
      "scripts/device-run.ts": "run",
      "scripts/probe.ts": "probe",
      "scripts/scheduler-jobs.test.ts": "jobs",
      "scripts/scheduler/worker.ts": "worker",
      "scripts/storage-device.ts": "storage",
    };
    storeFor(checkout(files), store).record(FILE, keys, 1);
    const isReused = (name: string) =>
      storeFor(checkout({ ...files, [name]: "changed" }), store).find(FILE)
        .hit != null;
    for (const name of [
      "eslint.config.js",
      "scripts/device-run.ts",
      "scripts/storage-device.ts",
    ])
      expect(isReused(name), name).toBe(true);
    for (const name of [
      "package.json",
      "scripts/probe.ts",
      "scripts/scheduler-jobs.test.ts",
      "scripts/scheduler/worker.ts",
    ])
      expect(isReused(name), name).toBe(false);
  });

  it("counts every script the scheduler and its tests import or name, and what those import, as the scheduler's input", () => {
    const repo = path.join(import.meta.dirname, "..");
    const covered = new Set(
      execFileSync("git", ["ls-files", "-co", "--", ...SCHEDULER_INPUTS], {
        cwd: repo,
        encoding: "utf8",
      }).split("\n"),
    );
    const reached = new Set<string>();
    const waiting = [...covered].filter((name) =>
      /^scripts\/scheduler.*\.ts$/.test(name),
    );
    expect(waiting).toContain("scripts/scheduler/worker.ts");
    const { imports } = JSON.parse(
      readFileSync(path.join(repo, "package.json"), "utf8"),
    ) as { imports: Record<string, string> };
    while (waiting.length > 0) {
      const name = waiting.pop() ?? "";
      if (reached.has(name) || !existsSync(path.join(repo, name))) continue;
      reached.add(name);
      const text = readFileSync(path.join(repo, name), "utf8");
      for (const [, found = ""] of text.matchAll(/"(\.{1,2}\/[^"]+\.ts)"/g))
        waiting.push(path.join(path.dirname(name), found));
      for (const [, found = ""] of text.matchAll(/"([\w-]+\.ts)"/g))
        waiting.push(`scripts/${found}`);
      for (const [, alias = "", found = ""] of text.matchAll(
        /"(#[\w-]+)\/([^"]+)"/g,
      ))
        waiting.push(
          path.normalize(
            (imports[`${alias}/*`] ?? "").replace("*", () => found),
          ),
        );
    }
    expect(reached).toContain("scripts/simctl.ts");
    expect(reached).toContain("packages/cli/src/leases.ts");
    expect([...reached].filter((name) => !covered.has(name))).toEqual([]);
  });

  it("reruns a test when a value it injected changes, and when nothing provides it", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    const keys = [...KEYS, "provide:tooling"];
    storeFor(checkout(BASE), store, { tooling: () => "1" }).record(
      FILE,
      keys,
      1,
    );
    expect(
      storeFor(checkout(BASE), store, { tooling: () => "1" }).find(FILE).hit,
    ).toBeDefined();
    expect(
      storeFor(checkout(BASE), store, { tooling: () => "2" }).find(FILE).hit,
    ).toBeUndefined();
    expect(storeFor(checkout(BASE), store).find(FILE).hit).toBeUndefined();
  });

  it("keys on the declared variables, never on a passed or undeclared one", () => {
    expect(wholeEnvironment({ NATIVIUM_RUN: "gate-1" })).toBe(
      wholeEnvironment({ NATIVIUM_RUN: "gate-2" }),
    );
    expect(wholeEnvironment({ NATIVIUM_UNDECLARED: "1" })).toBe(
      wholeEnvironment({ NATIVIUM_UNDECLARED: "2" }),
    );
    expect(wholeEnvironment({ NATIVIUM_PLANTED: "1" })).not.toBe(
      wholeEnvironment({ NATIVIUM_PLANTED: "2" }),
    );
  });

  it("refuses an entry that lacks the test file or the global keys", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    const root = checkout(BASE);
    const results = storeFor(root, store);
    expect(results.record(FILE, ["read:src/module.ts"], 1)).toBe(false);
    const folder = path.join(store, "v4", digest(FILE));
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, `${digest(`4\n${FILE}`)}.json`),
      JSON.stringify({ file: FILE, keys: [], ms: 1 }),
    );
    writeFileSync(path.join(folder, "broken.json"), "{");
    expect(results.find(FILE).hit).toBeUndefined();
  });

  it("keeps the 16 newest results of a file", () => {
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-results-"));
    for (let index = 0; index < 20; index++)
      storeFor(
        checkout({ ...BASE, "src/module.ts": String(index) }),
        store,
      ).record(FILE, KEYS, 1);
    expect(
      readdirSync(path.join(store, "v4", digest(FILE))).filter((name) =>
        name.endsWith(".json"),
      ),
    ).toHaveLength(16);
  });

  it("keeps a result that a run reused over newer ones that none did, once the run marks it used, and evicts it when nothing marks it", () => {
    expect(isKept(true)).toBe(true);
    expect(isKept(false)).toBe(false);
  });
});

describe("the audit", () => {
  const hits = [
    { file: "a", ms: 2000, auditedAt: 30 },
    { file: "b", ms: 4000, auditedAt: 10 },
    { file: "c", ms: 50_000, auditedAt: 0 },
    { file: "d", ms: 9000, auditedAt: 20 },
  ];

  it("fills idle workers with the least recently audited results that fit", () => {
    expect([...pickAudits(hits, [], 2)]).toEqual(["b", "d", "a"]);
    expect([...pickAudits(hits, [], 1)]).toEqual(["b", "a"]);
  });

  it("audits slow results only beside a run that already takes that long", () => {
    expect([...pickAudits(hits, [60_000], 2)]).toEqual(["c", "b", "a"]);
  });

  it("audits nothing when the run fills every worker", () => {
    expect(pickAudits(hits, [20_000, 20_000, 20_000], 3).size).toBe(0);
  });
});
