import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { expect, it, vi } from "vitest";
import { VITEST } from "./fast-steps.ts";
import { cache, FILES, project, repo } from "./test-cache-fixture.ts";
import { COORDINATOR, FORBIDDEN, outermost, SANDBOX } from "./test-sandbox.ts";
import { auditsOf, phasesOf, wall } from "./test-schedule.ts";
import { folderOf, GLOBAL, SCHEDULING } from "./test-store.ts";

function copyHalves(root: string): void {
  mkdirSync(path.join(root, "scripts"));
  for (const name of ["test-schedule.ts", "test-store.ts"])
    writeFileSync(
      path.join(root, "scripts", name),
      readFileSync(path.join(repo, "scripts", name), "utf8"),
    );
}

function run(root: string, store: string, flag = "on"): Array<string> {
  const { status, output } = cache(root, store, { FIXTURE_FLAG: flag });
  expect(status, output).toBe(0);
  const { ran } = JSON.parse(
    readFileSync(path.join(root, ".nativium/test-cache/last-run.json"), "utf8"),
  ) as { ran: Array<string> };
  return ran.toSorted((left, right) => left.localeCompare(right));
}

it("keys every module the test cache runs on, except the ones that only schedule and report", () => {
  const seen = new Set<string>();
  const pending = [
    "scripts/test-cache.ts",
    "scripts/test-trace.ts",
    "scripts/test-trace-setup.ts",
  ];
  for (let name = pending.pop(); name != null; name = pending.pop()) {
    if (seen.has(name) || SCHEDULING.includes(name)) continue;
    seen.add(name);
    const text = readFileSync(path.join(repo, name), "utf8");
    for (const [, local] of text.matchAll(/from "\.\/([\w/-]+\.ts)"/g))
      pending.push(`scripts/${local}`);
  }
  expect([...seen].filter((name) => !GLOBAL.includes(`read:${name}`))).toEqual(
    [],
  );
  for (const name of SCHEDULING) expect(GLOBAL).not.toContain(`read:${name}`);
});

it(
  "reruns exactly the tests whose inputs a planted change touched",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const all = Object.keys(FILES)
      .filter((name) => name.startsWith("test/"))
      .toSorted((left, right) => left.localeCompare(right));
    const always = ["test/inject.test.ts"];
    copyHalves(root);
    expect(run(root, store)).toEqual(all);
    expect(run(root, store)).toEqual(always);
    const planted: Array<[string, () => void, Array<string>]> = [
      [
        "a module's source",
        () =>
          writeFileSync(
            path.join(root, "src/value.ts"),
            "export const value = 2;\n",
          ),
        ["test/module.test.ts"],
      ],
      [
        "a file a test read",
        () => writeFileSync(path.join(root, "fixtures/data.txt"), "changed"),
        ["test/read.test.ts"],
      ],
      [
        "a file added to a listed folder",
        () => writeFileSync(path.join(root, "fixtures/list/two.txt"), "two"),
        ["test/list.test.ts"],
      ],
      [
        "the lockfile",
        () => writeFileSync(path.join(root, "pnpm-lock.yaml"), "lock 2"),
        all,
      ],
      [
        "a package script",
        () =>
          writeFileSync(
            path.join(root, "package.json"),
            JSON.stringify({
              name: "fixture",
              type: "module",
              scripts: { check: "true" },
            }),
          ),
        [],
      ],
      [
        "a package field that resolution reads",
        () =>
          writeFileSync(
            path.join(root, "package.json"),
            JSON.stringify({
              name: "fixture",
              type: "module",
              imports: { "#src/*": "./src/*.ts" },
              scripts: { check: "true" },
            }),
          ),
        all,
      ],
      [
        "the half of the test cache that schedules runs and reports them",
        () =>
          writeFileSync(
            path.join(root, "scripts/test-schedule.ts"),
            `${readFileSync(path.join(repo, "scripts/test-schedule.ts"), "utf8")}\n`,
          ),
        [],
      ],
      [
        "the half of the test cache that decides what a result means",
        () =>
          writeFileSync(
            path.join(root, "scripts/test-store.ts"),
            `${readFileSync(path.join(repo, "scripts/test-store.ts"), "utf8")}\n`,
          ),
        all,
      ],
      [
        "the vitest config",
        () =>
          writeFileSync(
            path.join(root, "vitest.config.ts"),
            `${FILES["vitest.config.ts"]}\n`,
          ),
        all,
      ],
    ];
    for (const [, plant, expected] of planted) {
      plant();
      expect(run(root, store)).toEqual(
        [...new Set([...expected, ...always])].toSorted((left, right) =>
          left.localeCompare(right),
        ),
      );
    }
    const elsewhere = project();
    copyHalves(elsewhere);
    expect(run(elsewhere, store)).not.toContain("test/plain.test.ts");
    expect(run(root, store, "off")).toEqual(all);
  },
);

it(
  "fails a part in which a whole test file skips, and never reuses a skipped file",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/skipped.test.ts"),
      `import { expect, it } from "vitest";
it.skipIf(true)("needs another platform", () => { expect(1).toBe(1); });
`,
    );
    const failing = cache(root, store, { NATIVIUM_FAST_PART: "linux" });
    expect(failing.status).toBe(1);
    expect(failing.output).toContain(
      "skipped file: test/skipped.test.ts skipped every test in the linux part",
    );
    expect(cache(root, store).status).toBe(0);
    expect(run(root, store)).toContain("test/skipped.test.ts");
  },
);

it(
  "fails a test file that starts Chromium without --no-sandbox, naming it, and passes one that passes the flag",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const browsers = realpathSync(
      mkdtempSync(path.join(os.tmpdir(), "nativium-cache-browsers-")),
    );
    const chromium = path.join(browsers, "chromium-1", "chrome-headless-shell");
    mkdirSync(path.dirname(chromium));
    writeFileSync(chromium, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const starts = (flags: Array<string>) =>
      `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("starts the browser", () => { expect(spawnSync(${JSON.stringify(chromium)}, ${JSON.stringify(flags)}).status).toBe(0); });
`;
    writeFileSync(
      path.join(root, "test/browser.test.ts"),
      starts(["--headless"]),
    );
    const env = { PLAYWRIGHT_BROWSERS_PATH: browsers };
    const refused = cache(root, store, env);
    expect(refused.status, refused.output).toBe(1);
    expect(refused.output).toContain(
      "test/browser.test.ts started chrome-headless-shell without --no-sandbox",
    );
    writeFileSync(
      path.join(root, "test/browser.test.ts"),
      starts(["--headless", "--no-sandbox"]),
    );
    const flagged = cache(root, store, env);
    expect(flagged.status, flagged.output).toBe(0);
  },
);

function lists(flags: Array<string>): string {
  return `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("lists the project", () => { expect(spawnSync("xcodebuild", ${JSON.stringify(["-list", "-json", ...flags])}).status).toBe(0); });
`;
}

it(
  "fails a test file that starts xcodebuild without its own DerivedData folder, naming the action, and passes one that sets IDECustomDerivedDataLocation",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const bin = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-xcode-"));
    writeFileSync(path.join(bin, "xcodebuild"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    writeFileSync(path.join(root, "test/xcode.test.ts"), lists([]));
    const env = { PATH: `${bin}:${process.env.PATH ?? ""}` };
    const refused = cache(root, store, env);
    expect(refused.status, refused.output).toBe(1);
    expect(refused.output).toContain(
      "test/xcode.test.ts started xcodebuild -list without its own DerivedData folder",
    );
    writeFileSync(
      path.join(root, "test/xcode.test.ts"),
      lists(["-IDECustomDerivedDataLocation=derived"]),
    );
    const placed = cache(root, store, env);
    expect(placed.status, placed.output).toBe(0);
  },
);

const SHUFFLED_SEED = "3";

function named(...files: Array<string>): typeof VITEST {
  return { ...VITEST, args: [...VITEST.args, ...files] };
}

it(
  "runs tests in a recorded seeded order when NATIVIUM_TEST_SHUFFLE is set, so a test that passes only after another fails under a seed that repeats it",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    copyHalves(root);
    writeFileSync(
      path.join(root, "test/order.test.ts"),
      `import { expect, it } from "vitest";
let isSet = false;
it("sets", () => {
  isSet = true;
});
it("reads", () => {
  expect(isSet).toBe(true);
});
`,
    );
    const step = named("test/order.test.ts");
    const plain = cache(root, store, {}, step);
    expect(plain.status, plain.output).toBe(0);
    expect(plain.output).not.toContain("shuffled:");
    const flagged = cache(
      root,
      store,
      { NATIVIUM_TEST_AUDIT: "1", NATIVIUM_TEST_SHUFFLE: SHUFFLED_SEED },
      step,
    );
    expect(flagged.status, flagged.output).not.toBe(0);
    expect(flagged.output).toContain(
      `shuffled: files and tests ran in the order of seed ${SHUFFLED_SEED}; NATIVIUM_TEST_SHUFFLE=${SHUFFLED_SEED} repeats it`,
    );
    const random = cache(
      root,
      store,
      { NATIVIUM_TEST_AUDIT: "1", NATIVIUM_TEST_SHUFFLE: "random" },
      step,
    );
    expect(random.output).toMatch(
      /^shuffled: files and tests ran in the order of seed \d+; NATIVIUM_TEST_SHUFFLE=\d+ repeats it$/m,
    );
  },
);

const FILES_SEED = "1";

it(
  "runs files in a recorded seeded order and tests in declared order when NATIVIUM_TEST_SHUFFLE names files:<seed>, so a file that passes only after another fails while a file whose tests depend on each other passes",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    copyHalves(root);
    writeFileSync(
      path.join(root, "vitest.config.ts"),
      FILES["vitest.config.ts"]?.replace(
        "  test: {",
        () => "  test: {\n    fileParallelism: false,",
      ) ?? "",
    );
    writeFileSync(
      path.join(root, "test/writes.test.ts"),
      `import { writeFileSync } from "node:fs";
import { it } from "vitest";
const PADDING = "${"x".repeat(4000)}";
it("leaves a marker", () => {
  writeFileSync(${JSON.stringify(`${root}.marker`)}, PADDING);
});
`,
    );
    writeFileSync(
      path.join(root, "test/reads.test.ts"),
      `import { existsSync, rmSync } from "node:fs";
import { expect, it } from "vitest";
it("finds the marker", () => {
  expect(existsSync(${JSON.stringify(`${root}.marker`)})).toBe(true);
  rmSync(${JSON.stringify(`${root}.marker`)});
});
`,
    );
    writeFileSync(
      path.join(root, "test/order.test.ts"),
      `import { expect, it } from "vitest";
let steps = 0;
for (const step of [1, 2, 3, 4, 5])
  it(\`takes step \${step}\`, () => {
    steps++;
    expect(steps).toBe(step);
  });
`,
    );
    const step = named(
      "test/writes.test.ts",
      "test/reads.test.ts",
      "test/order.test.ts",
    );
    const declared = cache(root, store, { NATIVIUM_TEST_AUDIT: "1" }, step);
    expect(declared.status, declared.output).toBe(0);
    expect(declared.output).not.toContain("shuffled:");
    rmSync(path.join(root, ".vite"), { recursive: true, force: true });
    const shuffled = cache(
      root,
      store,
      {
        NATIVIUM_TEST_AUDIT: "1",
        NATIVIUM_TEST_SHUFFLE: `files:${FILES_SEED}`,
      },
      step,
    );
    expect(shuffled.status, shuffled.output).not.toBe(0);
    const plain = stripVTControlCharacters(shuffled.output);
    expect(plain).toContain("test/reads.test.ts > finds the marker");
    expect(plain).not.toContain("test/order.test.ts > takes step");
    expect(shuffled.output).toContain(
      `shuffled: files ran in the order of seed ${FILES_SEED}, tests in declared order; NATIVIUM_TEST_SHUFFLE=files:${FILES_SEED} repeats it`,
    );
  },
);

it(
  "exits 75 naming NATIVIUM_TEST_STORE when the store it names can't be created, as a scheduler job without TMPDIR found when its store resolved under the root folder",
  { timeout: 120_000 },
  () => {
    const root = project();
    const locked = mkdtempSync(
      path.join(os.tmpdir(), "nativium-cache-locked-"),
    );
    chmodSync(locked, 0o500);
    try {
      const store = path.join(locked, "store");
      const run = cache(root, store);
      expect(run.status, run.output).toBe(75);
      expect(run.output).toContain(
        `infrastructure failure: ${os.hostname()} can't create ${store}, the test-results store that NATIVIUM_TEST_STORE names (EACCES)`,
      );
      expect(run.output).not.toContain("reused");
    } finally {
      chmodSync(locked, 0o700);
      rmSync(locked, { recursive: true, force: true });
    }
  },
);

function guarded(root: string): void {
  writeFileSync(
    path.join(root, "test/guarded.test.ts"),
    `import { it } from "vitest";
${["it", "runIf(false)"].join(".")}("needs a host this machine isn't", () => {});
`,
  );
  mkdirSync(path.join(root, "tools"), { recursive: true });
  writeFileSync(
    path.join(root, "tools/exclusions.yaml"),
    `- file: test/guarded.test.ts
  match: runIf(false)
  kind: environment guard
  reason: Planted.
  track: speed
`,
  );
}

const EMPTY = "no test ran: every test in the file that ran was skipped";
const GUARD =
  "test/guarded.test.ts: skipped by runIf(false) (environment guard)";

it(
  "fails a run through the test cache whose files skipped every test, naming each file's guard, and passes one where another file's tests ran",
  { timeout: 120_000 },
  () => {
    const root = project();
    guarded(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const empty = cache(root, store, {}, named("test/guarded.test.ts"));
    expect(empty.status, empty.output).toBe(1);
    expect(empty.output).toContain(EMPTY);
    expect(empty.output).toContain(GUARD);
    const mixed = cache(
      root,
      store,
      {},
      named("test/guarded.test.ts", "test/plain.test.ts"),
    );
    expect(mixed.status, mixed.output).toBe(0);
    expect(mixed.output).not.toContain("no test ran");
  },
);

it(
  "fails a plain vitest run whose files skipped every test, naming each file's guard, through the repo's global setup, and passes one where another file's tests ran",
  { timeout: 120_000 },
  () => {
    const config = readFileSync(path.join(repo, "vitest.config.ts"), "utf8");
    const setup = /globalSetup: \[([^\]]*)\]/.exec(config)?.[1] ?? "";
    expect(setup).toContain('"scripts/test-empty-run.ts"');
    const root = project();
    guarded(root);
    writeFileSync(
      path.join(root, "vitest.config.ts"),
      (FILES["vitest.config.ts"] ?? "").replace(
        'globalSetup: ["setup.ts"]',
        () =>
          `globalSetup: ["setup.ts", ${JSON.stringify(path.join(repo, "scripts/test-empty-run.ts"))}]`,
      ),
    );
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env))
      if (value != null && !/^(?:VITEST|NATIVIUM_TEST_)/.test(name))
        env[name] = value;
    const vitest = (...files: Array<string>) =>
      spawnSync(
        process.execPath,
        [path.join(repo, "node_modules/vitest/vitest.mjs"), "run", ...files],
        { cwd: root, encoding: "utf8", env, timeout: 120_000 },
      );
    const empty = vitest("test/guarded.test.ts");
    const output = stripVTControlCharacters(`${empty.stdout}${empty.stderr}`);
    expect(empty.status, output).toBe(1);
    expect(output).toContain(EMPTY);
    expect(output).toContain(GUARD);
    const mixed = vitest("test/guarded.test.ts", "test/plain.test.ts");
    expect(mixed.status, `${mixed.stdout}${mixed.stderr}`).toBe(0);
  },
);

it(
  "fails a run whose named files select nothing, naming each file and why, and runs a named file its part holds",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/page-chromium.test.ts"),
      `import { expect, it } from "vitest";
it("runs", () => { expect(1).toBe(1); });
`,
    );
    const linux = { NATIVIUM_FAST_PART: "linux" };
    const held = cache(root, store, linux, named("test/plain.test.ts"));
    expect(held.status, held.output).toBe(0);
    expect(held.output).toContain("reused 0 of 1 files");
    const elsewhere = cache(
      root,
      store,
      linux,
      named("test/page-chromium.test.ts", "test/missing.test.ts"),
    );
    expect(elsewhere.status, elsewhere.output).toBe(1);
    expect(elsewhere.output).toContain(
      "test/page-chromium.test.ts: selects only test/page-chromium.test.ts, which the linux part leaves to the mac part",
    );
    expect(elsewhere.output).toContain(
      "test/missing.test.ts: selects no test file",
    );
    expect(elsewhere.output).not.toContain("reused");
    const partly = cache(
      root,
      store,
      linux,
      named("test/plain.test.ts", "test/missing.test.ts"),
    );
    expect(partly.status, partly.output).toBe(1);
    expect(partly.output).toContain(
      "test/missing.test.ts: selects no test file",
    );
  },
);

it(
  "keeps an audited file's failure output in the store beside its audit entry",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/audited.test.ts"),
      `import process from "node:process";
import { expect, it } from "vitest";
it("passes until the run is red", () => { expect(process.env.NATIVIUM_RUN ?? "").not.toBe("red"); });
`,
    );
    const unborn = path.join(store, "unborn");
    const alone = cache(
      root,
      unborn,
      { NATIVIUM_RUN: "red" },
      { ...VITEST, args: [...VITEST.args, "test/audited.test.ts"] },
    );
    expect(alone.status).toBe(1);
    expect(alone.output).not.toContain("ENOENT");
    expect(readFileSync(path.join(unborn, "audits.jsonl"), "utf8")).toContain(
      '"failed":[]',
    );
    expect(cache(root, store).status).toBe(0);
    const { status, output } = cache(root, store, {
      NATIVIUM_RUN: "red",
      NATIVIUM_TEST_AUDIT: "1",
    });
    expect(status, output).toBe(1);
    const entries = readFileSync(path.join(store, "audits.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            checkout: string;
            failed: Array<string>;
            outputs: Record<string, string>;
          },
      );
    const last = entries.at(-1);
    expect(last?.checkout).toBe(realpathSync(root));
    expect(last?.failed, output).toEqual(["test/audited.test.ts"]);
    const kept = last?.outputs["test/audited.test.ts"] ?? "";
    expect(path.dirname(kept)).toBe(path.join(store, "audits"));
    const text = readFileSync(kept, "utf8");
    expect(text).toContain("passes until the run is red");
    expect(text).toContain("expected 'red' not to be 'red'");
    expect(text).toMatch(/^load average: /m);
  },
);

it(
  "removes every variable the environment sets but does not declare before Vitest starts, for the test and its children, so an ambient one leaves the result unchanged",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const names = ["NODE_COMPILE_CACHE", "NATIVIUM_SCHEDULER_ADMITTED"];
    writeFileSync(
      path.join(root, "test/ambient.test.ts"),
      `import { execFileSync } from "node:child_process";
import process from "node:process";
import { expect, it } from "vitest";
const names = ${JSON.stringify(names)};
it("sees no ambient variable", () => {
  expect(names.filter((name) => process.env[name] != null)).toEqual([]);
  expect(execFileSync(process.execPath, ["-p", "JSON.stringify(Object.keys(process.env).filter((name) => " + JSON.stringify(names) + ".includes(name)))"], { encoding: "utf8" }).trim()).toBe("[]");
});
`,
    );
    const ambient = cache(root, store, {
      FIXTURE_FLAG: "on",
      NODE_COMPILE_CACHE: mkdtempSync(
        path.join(os.tmpdir(), "nativium-compile-cache-"),
      ),
      NATIVIUM_SCHEDULER_ADMITTED: "1",
    });
    expect(ambient.status, ambient.output).toBe(0);
    expect(run(root, store)).not.toContain("test/ambient.test.ts");
  },
);

it(
  "reruns every file when NATIVIUM_JOB_ENV, the scheduler's hash of how it sets up a job, changes, names that variable as the reason, and reuses them while it stays the same",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const ran = (jobEnv: string) => {
      const { status, output } = cache(root, store, {
        FIXTURE_FLAG: "on",
        NATIVIUM_JOB_ENV: jobEnv,
      });
      expect(status, output).toBe(0);
      return {
        output,
        ran: (
          JSON.parse(
            readFileSync(
              path.join(root, ".nativium/test-cache/last-run.json"),
              "utf8",
            ),
          ) as { ran: Array<string> }
        ).ran.toSorted((left, right) => left.localeCompare(right)),
      };
    };
    const all = ran("before").ran;
    expect(ran("before").ran.length).toBeLessThan(all.length);
    const after = ran("after");
    expect(after.ran).toEqual(all);
    expect(after.output).toMatch(
      /^rerun because: env:NATIVIUM_JOB_ENV \(\d+\)/m,
    );
    expect(after.output).not.toContain("env:declared");
  },
);

it("never reuses a file whose run left no trace", { timeout: 120_000 }, () => {
  const root = project();
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
  writeFileSync(
    path.join(root, "vitest.config.ts"),
    FILES["vitest.config.ts"]?.replace(/ {4}setupFiles: .*\n/, "") ?? "",
  );
  const all = Object.keys(FILES)
    .filter((name) => name.startsWith("test/"))
    .toSorted((left, right) => left.localeCompare(right));
  expect(run(root, store)).toEqual(all);
  expect(run(root, store)).toEqual(all);
});

it(
  "reruns a test when a path outside the repo that it checked changes",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const outside = path.join(os.homedir(), ".cache/nativium/test-outside");
    mkdirSync(outside, { recursive: true });
    const away = mkdtempSync(path.join(outside, "flag-"));
    try {
      writeFileSync(
        path.join(root, "test/outside.test.ts"),
        `import { existsSync } from "node:fs";
import { expect, it } from "vitest";
it("checks a flag outside the repo", () => { expect(existsSync(${JSON.stringify(path.join(away, "flag"))})).toBe(false); });
`,
      );
      expect(run(root, store)).toContain("test/outside.test.ts");
      expect(run(root, store)).not.toContain("test/outside.test.ts");
      writeFileSync(path.join(away, "flag"), "");
      const { status, output } = cache(root, store);
      expect(status).toBe(1);
      expect(output).toContain("test/outside.test.ts");
    } finally {
      rmSync(away, { recursive: true, force: true });
    }
  },
);

it(
  "runs tests outside the environment a pnpm script adds, so a test that needs it fails",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/pnpm.test.ts"),
      `import process from "node:process";
import { expect, it } from "vitest";
it("sees no pnpm script environment", () => {
  expect(process.env.npm_execpath).toBeUndefined();
  expect(process.env.npm_config_user_agent).toBeUndefined();
  expect(process.env.PATH).not.toContain("node_modules/.bin");
  expect(process.env.PATH).not.toContain("/pnpm-bin");
});
`,
    );
    const { status, output } = cache(root, store, {
      npm_execpath: "/opt/pnpm-bin/pnpm.cjs",
      npm_config_user_agent: "pnpm/12.23.0",
      PATH: [
        path.join(root, "node_modules", ".bin"),
        "/opt/pnpm-bin",
        process.env.PATH ?? "",
      ].join(path.delimiter),
    });
    expect(output).not.toContain("test/pnpm.test.ts >");
    expect(status).toBe(0);
  },
);

it(
  "exits promptly when the Chromium global setup fails",
  { timeout: 150_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "setup.ts"),
      `export { default } from ${JSON.stringify(path.join(repo, "scripts/test-chromium.ts"))};\n`,
    );
    const started = performance.now();
    const { status, output } = cache(root, store, {
      PLAYWRIGHT_BROWSERS_PATH: "/nonexistent",
    });
    expect(status, output).toBe(1);
    expect(output).toContain("a shared Chromium server exited");
    expect(performance.now() - started).toBeLessThan(60_000);
  },
);

function plant(root: string, name: string, body: string): void {
  writeFileSync(
    path.join(root, "test", name),
    `import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import os from "node:os";
import { expect, it } from "vitest";
it("writes", () => {
  ${body}
  expect(1).toBe(1);
});
`,
  );
}

it(
  "fails a test file that writes the checkout's node_modules or tree outside the declared outputs, naming the file and each path, and the sandbox denies every write, a child's too",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const real = realpathSync(repo);
    const added = path.join(
      real,
      "node_modules",
      `.sandbox-plant-${process.pid}`,
    );
    const stray = path.join(real, `sandbox-plant-${process.pid}.txt`);
    const child = path.join(real, `sandbox-plant-${process.pid}-child.txt`);
    plant(
      root,
      "stray.test.ts",
      `for (const write of [
    () => mkdirSync(${JSON.stringify(path.join(root, "node_modules", path.basename(added)))}),
    () => writeFileSync(${JSON.stringify(stray)}, ""),
  ])
    try { write(); } catch {}
  spawnSync("touch", [${JSON.stringify(child)}]);`,
    );
    try {
      const { status, output } = cache(root, store);
      expect(status, output).toBe(1);
      expect(output).toContain(
        `test/stray.test.ts wrote ${added}, ${stray}, outside the outputs declared in tools/test-outputs.json, so the sandbox denied it`,
      );
      for (const file of [added, stray, child])
        expect(existsSync(file), file).toBe(false);
    } finally {
      for (const file of [added, stray, child])
        rmSync(file, { recursive: true, force: true });
    }
  },
);

it(
  "fails a test file that reads the scheduler's settings or connects to its coordinator, naming each, and the sandbox denies both, a child's too, while the host's network and every other port stay reachable",
  { timeout: 120_000 },
  async () => {
    const isInside = process.env[SANDBOX] != null;
    let requests = 0;
    const server = createServer((_, response) => {
      requests++;
      response.end();
    });
    server.listen(0, "127.0.0.1");
    const open = createServer((_, response) => response.end());
    open.listen(0, "127.0.0.1");
    await Promise.all([once(server, "listening"), once(open, "listening")]);
    const address = server.address();
    const reachable = open.address();
    const other =
      typeof reachable === "object" && reachable != null ? reachable.port : NaN;
    const fixture = realpathSync(
      mkdtempSync(path.join(os.tmpdir(), "nativium-forbidden-")),
    );
    const folder = isInside
      ? ((process.env[FORBIDDEN] ?? "").split(path.delimiter)[0] ?? "")
      : fixture;
    const port = isInside
      ? Number(process.env[COORDINATOR])
      : typeof address === "object" && address != null
        ? address.port
        : NaN;
    const settings = path.join(folder, "scheduler.json");
    if (!isInside)
      writeFileSync(
        settings,
        JSON.stringify({ url: `http://127.0.0.1:${port}` }),
      );
    const root = project();
    const report = path.join(root, "report.json");
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test", "reach.test.ts"),
      `import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
it("reaches", () => {
  const child = spawnSync(process.execPath, ["-e", ${JSON.stringify(`const { readFileSync } = require("node:fs"); const net = require("node:net"); let read = "read"; try { readFileSync(${JSON.stringify(settings)}); } catch (error) { read = error.code; } const reach = (port) => new Promise((resolve) => { const socket = net.connect(port, "127.0.0.1"); socket.on("connect", () => { socket.destroy(); resolve("connected"); }); socket.on("error", (error) => resolve(error.code)); }); const external = Object.values(require("node:os").networkInterfaces()).flat().some((entry) => !entry.internal); Promise.all([reach(${port}), reach(${other})]).then(([connect, open]) => console.log(JSON.stringify({ read, connect, open, external })));`)}], { encoding: "utf8" });
  writeFileSync(${JSON.stringify(report)}, child.stdout);
  expect(1).toBe(1);
});
`,
    );
    try {
      const { status, output } = cache(root, store, {
        [FORBIDDEN]: folder,
        [COORDINATOR]: String(port),
      });
      expect(status, output).toBe(1);
      expect(output).toContain(
        `test/reach.test.ts reached ${settings}, inside ${folder}, which holds this machine's scheduler settings and installs, so the sandbox denied it`,
      );
      expect(output).toContain(
        `test/reach.test.ts connected to port ${port}, where this machine's scheduler coordinator listens, so the sandbox denied it`,
      );
      const { read, connect, open, external } = JSON.parse(
        readFileSync(report, "utf8"),
      ) as { read: string; connect: string; open: string; external: boolean };
      expect(["EPERM", "EACCES"]).toContain(read);
      expect(["EPERM", "EACCES", "ECONNREFUSED"]).toContain(connect);
      expect(open).toBe("connected");
      expect(external).toBe(true);
      if (!isInside) expect(requests).toBe(0);
    } finally {
      server.close();
      open.close();
      rmSync(fixture, { recursive: true, force: true });
    }
  },
);

it.runIf(process.platform === "darwin")(
  "fails a test file whose tool sandboxes itself inside the test sandbox, naming the flags that turn its own sandbox off",
  { timeout: 180_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    plant(
      root,
      "nested.test.ts",
      `const folder = \`\${os.tmpdir()}/nativium-nested-\${process.pid}\`;
  mkdirSync(\`\${folder}/Sources/Plant\`, { recursive: true });
  writeFileSync(\`\${folder}/Package.swift\`, '// swift-tools-version:5.9\\nimport PackageDescription\\nlet package = Package(name: "Plant", targets: [.target(name: "Plant")])\\n');
  writeFileSync(\`\${folder}/Sources/Plant/Plant.swift\`, "public let plant = 1\\n");
  const listed = spawnSync("xcodebuild", ["-list", "-json", \`-IDECustomDerivedDataLocation=\${folder}/derived\`], { cwd: folder, encoding: "utf8" });
  expect(listed.status, listed.stdout + listed.stderr).toBe(0);`,
    );
    const { status, output } = cache(root, store);
    expect(status, output).toBe(1);
    expect(output).toContain(
      "test/nested.test.ts started a tool that sandboxes itself, which can't run nested inside the test sandbox: pass -IDEPackageSupportDisableManifestSandbox=YES to xcodebuild, or --disable-sandbox to swift package, build, or test",
    );
  },
);

it("declares no output inside another, since a test can't remove a folder that bwrap mounted", () => {
  expect(
    outermost([
      "/a/node_modules",
      "/a/node_modules/.cache",
      "/a/node_modules-b",
    ]),
  ).toEqual(["/a/node_modules", "/a/node_modules-b"]);
});

it(
  "lets a test write its temporary folder and the caches declared in the workspace's node_modules",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const cached = path.join(
      realpathSync(repo),
      "node_modules",
      ".vite",
      `sandbox-plant-${process.pid}`,
    );
    plant(
      root,
      "caches.test.ts",
      `writeFileSync(os.tmpdir() + "/sandbox-plant-${process.pid}", "");
  writeFileSync(${JSON.stringify(path.join(root, "node_modules", ".vite", path.basename(cached)))}, "");`,
    );
    try {
      const { status, output } = cache(root, store);
      expect(status, output).toBe(0);
      expect(existsSync(cached)).toBe(true);
    } finally {
      rmSync(cached, { force: true });
      rmSync(path.join(os.tmpdir(), `sandbox-plant-${process.pid}`), {
        force: true,
      });
    }
  },
);

it(
  "keeps a detached child that outlives the run inside the sandbox",
  { timeout: 120_000 },
  async () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const late = path.join(
      realpathSync(repo),
      "node_modules",
      `.sandbox-late-${process.pid}`,
    );
    writeFileSync(
      path.join(root, "setup.ts"),
      `import { spawn } from "node:child_process";
import process from "node:process";
import type { TestProject } from "vitest/node";
export default function setup({ provide }: TestProject): () => void {
  provide("greeting" as never, "hello" as never);
  return () => {
    spawn(process.execPath, ["-e", ${JSON.stringify(`setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(late)}, ""), 800)`)}], { detached: true, stdio: "ignore" }).unref();
  };
}
`,
    );
    try {
      const { status, output } = cache(root, store);
      expect(status, output).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      expect(existsSync(late)).toBe(false);
    } finally {
      rmSync(late, { force: true });
    }
  },
);

it(
  "reuses a file whose processes spawn only the programs tools/test-programs.json declares for it, reruns it when a file passed to one changes, and never reuses it once the declaration is gone",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const declared = "test/declared.test.ts";
    const declaration = path.join(root, "tools/test-programs.json");
    writeFileSync(path.join(root, "fixtures/script.sh"), "echo one\n");
    writeFileSync(
      path.join(root, declared),
      `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("runs a script", () => { expect(spawnSync("sh", ["fixtures/script.sh"], { encoding: "utf8" }).stdout).not.toBe(""); });
`,
    );
    writeFileSync(
      declaration,
      JSON.stringify({ [declared]: { sh: "runs the fixture's script" } }),
    );
    expect(run(root, store)).toContain(declared);
    expect(run(root, store)).not.toContain(declared);
    writeFileSync(path.join(root, "fixtures/script.sh"), "echo two\n");
    expect(run(root, store)).toContain(declared);
    expect(run(root, store)).not.toContain(declared);
    rmSync(declaration);
    expect(run(root, store)).toContain(declared);
    expect(run(root, store)).toContain(declared);
  },
);

it(
  "refuses a declaration that names a pattern or a path instead of one program",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "tools/test-programs.json"),
      JSON.stringify({ "test/*.test.ts": { "s*": "any shell" } }),
    );
    const { status, output } = cache(root, store);
    expect(status).not.toBe(0);
    expect(output).toContain('declares "s*" for test/*.test.ts');
  },
);

it(
  "plans an empty store as every file at the default, a warm one as only the files it reruns, each at its measured wall time, a file the tracer can't see included, and the reused files an audit share reruns at their share of their wall time",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/opaque.test.ts"),
      `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("waits on a tool the tracer can't see into", () => { expect(spawnSync("sleep", ["1.5"]).status).toBe(0); });
`,
    );
    const plan = (audit?: string) => {
      const { status, output } = cache(root, store, {
        NATIVIUM_TEST_PLAN: "1",
        ...(audit != null && { NATIVIUM_TEST_AUDIT: audit }),
      });
      expect(status, output).toBe(0);
      return JSON.parse(
        /^test cache plan: (.*)$/m.exec(output)?.[1] ?? "null",
      ) as Array<number>;
    };
    const files = Object.keys(FILES).filter((name) => name.startsWith("test/"));
    expect(plan()).toEqual([...files, "test/opaque.test.ts"].map(() => 5000));
    run(root, store);
    const warm = plan();
    expect(warm).toHaveLength(2);
    expect(Math.max(...warm)).toBeGreaterThanOrEqual(1500);
    expect(Math.max(...warm)).toBeLessThan(5000);
    const audited = plan("1");
    expect(audited).toHaveLength(files.length + 1);
    expect(audited.filter((ms) => ms > 0)).toHaveLength(files.length + 1);
    const half = plan("0.5");
    let all = 0;
    let shared = 0;
    for (const ms of audited) all += ms;
    for (const ms of half) shared += ms;
    expect(shared).toBeLessThan(all);
    expect(shared).toBeGreaterThan(Math.max(...warm));
  },
);

const LONG = "test/long.test.ts";

it(
  "starts the longest file first by the times in the store, and a file with no time before every other, while the control vitest-order starts a long file that is small and new to the checkout last",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const log = `${root}.log`;
    const starts = (name: string, ms: number, padding: number) =>
      writeFileSync(
        path.join(root, `test/${name}.test.ts`),
        String.raw`import { appendFileSync } from "node:fs";
import { it } from "vitest";
it("starts", async () => {
  appendFileSync(${JSON.stringify(log)}, "${name}\n");
  await new Promise((resolve) => setTimeout(resolve, ${ms}));
});
// ${"x".repeat(padding)}
`,
      );
    writeFileSync(
      path.join(root, "vitest.config.ts"),
      FILES["vitest.config.ts"]?.replace(
        "  test: {",
        () => "  test: {\n    fileParallelism: false,",
      ) ?? "",
    );
    const order = (names: Array<string>, plant = "") => {
      rmSync(log, { force: true });
      const { status, output } = cache(
        root,
        store,
        { NATIVIUM_TEST_AUDIT: "1", NATIVIUM_SCHEDULER_PLANT: plant },
        named(...names.map((name) => `test/${name}.test.ts`)),
      );
      expect(status, output).toBe(0);
      return readFileSync(log, "utf8").trim().split("\n");
    };
    const forget = () =>
      rmSync(path.join(root, ".vite"), { recursive: true, force: true });
    starts("short", 0, 4000);
    starts("middle", 600, 2000);
    starts("long", 1500, 0);
    order(["short", "middle"]);
    const all = ["short", "middle", "long"];
    expect(wall(store, LONG)).toBeUndefined();
    expect(order(all, "vitest-order").at(-1)).toBe("long");
    rmSync(folderOf(store, LONG), { recursive: true });
    forget();
    expect(order(all)).toEqual(["long", "middle", "short"]);
    expect(wall(store, LONG)).toBeGreaterThan(1500);
    forget();
    expect(order(all, "vitest-order")).toEqual(["short", "middle", "long"]);
    forget();
    expect(order(all)).toEqual(["long", "middle", "short"]);
  },
);

it(
  "runs the scheduler's tests after the rest, a quarter of the cores' worth at a time, and keeps a failure or an unhandled error from before them, while the control scheduler-tests-beside runs them beside the rest and last-pass-only loses the failure",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const config = path.join(root, "vitest.config.ts");
    writeFileSync(
      config,
      readFileSync(config, "utf8").replace(
        '"test/*.test.ts"]',
        '"test/*.test.ts", "scripts/*.test.ts"],\n    maxWorkers: 2',
      ),
    );
    const started = `${root}.started`;
    mkdirSync(path.join(root, "scripts"));
    writeFileSync(
      path.join(root, "scripts/scheduler-late.test.ts"),
      `import { writeFileSync } from "node:fs";
import { it } from "vitest";
it("starts", () => { writeFileSync(${JSON.stringify(started)}, ""); });
`,
    );
    writeFileSync(
      path.join(root, "test/beside.test.ts"),
      `import { existsSync } from "node:fs";
import process from "node:process";
import { expect, it } from "vitest";
it("waits", { timeout: 60_000 }, async () => {
  const deadline = Date.now() + 10_000;
  while (!existsSync(${JSON.stringify(started)}) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  console.log(existsSync(${JSON.stringify(started)}) ? "ran beside it" : "ran before it");
  if (process.env.FIXTURE_FLAG === "stray") void Promise.reject(new Error("a stray error"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(process.env.FIXTURE_FLAG).not.toBe("fail");
});
`,
    );
    const both = (extra: Record<string, string>) => {
      rmSync(started, { force: true });
      const result = cache(
        root,
        store,
        { NATIVIUM_TEST_AUDIT: "1", ...extra },
        named("test/beside.test.ts", "scheduler-late"),
      );
      expect(existsSync(started), result.output).toBe(true);
      return result;
    };
    const after = both({});
    expect(after.status, after.output).toBe(0);
    expect(after.output).toContain("ran before it");
    expect(after.output).toContain("of 2 files, audited 0, recorded 2");
    const stray = both({ FIXTURE_FLAG: "stray" });
    expect(stray.output).toContain("a stray error");
    expect(stray.status, stray.output).toBe(1);
    const failed = both({ FIXTURE_FLAG: "fail" });
    expect(failed.status, failed.output).toBe(1);
    expect(failed.output).toMatch(/FAIL.*test\/beside\.test\.ts/);
    const lost = both({
      FIXTURE_FLAG: "fail",
      NATIVIUM_SCHEDULER_PLANT: "last-pass-only",
    });
    expect(lost.status, lost.output).toBe(0);
    const beside = both({ NATIVIUM_SCHEDULER_PLANT: "scheduler-tests-beside" });
    expect(beside.status, beside.output).toBe(0);
    expect(beside.output).toContain("ran beside it");
    const files = ["test/a.test.ts", "scripts/scheduler-a.test.ts"];
    const few = Math.ceil(os.availableParallelism() / 4);
    expect(phasesOf(files, (file) => file, few + 1)).toEqual([
      { items: files.slice(0, 1), workers: few + 1 },
      { items: files.slice(1), workers: few },
    ]);
    expect(phasesOf(files.slice(1), (file) => file, 1)).toEqual([
      { items: files.slice(1), workers: 1 },
    ]);
  },
);

it(
  "writes down what every passing file read when another file leaves an unhandled rejection, though it records none of them in the store and the run fails",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/stray.test.ts"),
      `import process from "node:process";
import { it } from "vitest";
it("leaves a rejection", async () => {
  if (process.env.FIXTURE_FLAG === "stray") void Promise.reject(new Error("a stray error"));
  await new Promise((resolve) => setTimeout(resolve, 100));
});
`,
    );
    const both = (flag: string) =>
      cache(
        root,
        store,
        { FIXTURE_FLAG: flag, NATIVIUM_JOB_ENV: "0123456789abcdef" },
        named("test/module.test.ts", "test/stray.test.ts"),
      );
    const stray = both("stray");
    expect(stray.output).toContain("a stray error");
    expect(stray.status, stray.output).toBe(1);
    const reads = JSON.parse(
      readFileSync(path.join(root, ".nativium/test-cache/reads.json"), "utf8"),
    ) as Record<string, Array<string>>;
    expect(reads["test/module.test.ts"], stray.output).toContain(
      "src/value.ts",
    );
    expect(stray.output).toContain(
      "test cache: recorded nothing inside a job: vitest reported 1 unhandled errors, so it trusted none of 2 passing files",
    );
    const after = both("on");
    expect(after.status, after.output).toBe(0);
    expect(after.output).toContain(
      "reused 0 of 2 files, audited 0, recorded 2",
    );
  },
);

it(
  "reuses a scheduler test the tracer can't see into until the scheduler or a script it uses changes, also when a plugin of the vitest config changes and every other test runs again, never picks it to fill idle workers, and still reruns any other such test every time",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const config = path.join(root, "vitest.config.ts");
    const plugins = path.join(root, "packages/vite/src/plugins.ts");
    mkdirSync(path.dirname(plugins), { recursive: true });
    writeFileSync(plugins, "export const plugins = [];\n");
    writeFileSync(
      config,
      `import { plugins } from "./packages/vite/src/plugins.ts";
${readFileSync(config, "utf8")
  .replace('"test/*.test.ts"', '"test/*.test.ts", "scripts/*.test.ts"')
  .replace("  test: {", "  plugins,\n  test: {")}`,
    );
    const opaque = `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("runs a tool the tracer can't see into", () => { expect(spawnSync("sleep", ["0"]).status).toBe(0); });
`;
    mkdirSync(path.join(root, "scripts/scheduler"), { recursive: true });
    writeFileSync(path.join(root, "scripts/scheduler-opaque.test.ts"), opaque);
    writeFileSync(path.join(root, "scripts/packed.test.ts"), opaque);
    writeFileSync(path.join(root, "test/opaque.test.ts"), opaque);
    const always = [
      "scripts/packed.test.ts",
      "test/inject.test.ts",
      "test/opaque.test.ts",
    ];
    expect(run(root, store)).toContain("scripts/scheduler-opaque.test.ts");
    expect(run(root, store)).toEqual(always);
    writeFileSync(path.join(root, "src/value.ts"), "export const value = 2;\n");
    writeFileSync(path.join(root, "NOTES.md"), "notes");
    expect(run(root, store)).toEqual([
      "scripts/packed.test.ts",
      "test/inject.test.ts",
      "test/module.test.ts",
      "test/opaque.test.ts",
    ]);
    for (const name of ["scripts/storage-device.ts", "eslint.config.js"]) {
      writeFileSync(path.join(root, name), "");
      expect(run(root, store), name).toEqual(always);
    }
    writeFileSync(plugins, 'export const plugins = [{ name: "none" }];\n');
    const others = run(root, store);
    expect(others).toEqual(
      expect.arrayContaining(["test/module.test.ts", "test/plain.test.ts"]),
    );
    expect(others).not.toContain("scripts/scheduler-opaque.test.ts");
    for (const name of ["scripts/scheduler/worker.sh", "scripts/probe.ts"]) {
      writeFileSync(path.join(root, name), "");
      expect(run(root, store), name).toEqual([
        "scripts/packed.test.ts",
        "scripts/scheduler-opaque.test.ts",
        ...always.slice(1),
      ]);
      expect(run(root, store), name).toEqual(always);
    }
    vi.stubEnv("NATIVIUM_TEST_AUDIT", undefined);
    const hits = new Map([
      ["scripts/scheduler-opaque.test.ts", 5],
      ["test/plain.test.ts", 5],
    ]);
    expect(
      auditsOf(store, hits, [], new Set(["scripts/scheduler-opaque.test.ts"])),
    ).toEqual(new Set(["test/plain.test.ts"]));
    vi.unstubAllEnvs();
  },
);
