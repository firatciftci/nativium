import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, expect, it } from "vitest";
import { pickAudits, reasonsOf } from "./test-schedule.ts";
import { digest, fingerprints, openStore } from "./test-store.ts";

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

function storeFor(root: string, store: string, provided = {}) {
  return openStore(store, fingerprints(root, provided));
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
    const opened = storeFor(root, store);
    expect(opened.record(FILE, ["read:src/module.ts"], 1)).toBe(false);
    const folder = path.join(store, "v4", digest(FILE));
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, `${digest(`4\n${FILE}`)}.json`),
      JSON.stringify({ file: FILE, keys: [], ms: 1 }),
    );
    writeFileSync(path.join(folder, "broken.json"), "{");
    expect(opened.find(FILE).hit).toBeUndefined();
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
