import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { appFlows } from "#oracle/a11y-pages";
import type { Keyed, Listing } from "./device-keys.ts";
import { isCovered } from "./areas.ts";
import { keyOf } from "./device-keys.ts";
import {
  classify,
  limitOf,
  needs,
  plan,
  shard,
  unfinished,
  worst,
} from "./device-run.ts";
import { ownFilesOf, readsOf, SUITES } from "./device-suites.ts";
import { isEventually, suiteExit } from "./device.ts";
import { differences } from "./toolchain.ts";

const root = path.resolve(import.meta.dirname, "..");

it("fails a suite when any unit's verdict fails, wherever it stands among the others", () => {
  const units = ["wpt 1/1", "reload", "calls"];
  expect(suiteExit(units.map((unit) => [unit, true]))).toBe(0);
  for (const planted of units)
    expect(
      suiteExit(units.map((unit) => [unit, unit !== planted])),
      planted,
    ).toBe(1);
});

it("tells a code failure from an infrastructure fault and a missed control", () => {
  expect(classify(0, "", false)).toEqual({ result: "pass" });
  expect(classify(1, "AssertionError: 3 differences", false)).toEqual({
    result: "fail",
  });
  expect(
    classify(1, "InfraError: the simulator dropped; run it again", false),
  ).toEqual({ result: "infra", reason: "the simulator dropped; run it again" });
  expect(classify(null, "", false).result).toBe("infra");
  expect(
    classify(
      1,
      'text: 1 differences\ncontrol detected: + button "planted fault"',
      true,
    ),
  ).toEqual({ result: "pass", reason: '+ button "planted fault"' });
  expect(classify(1, "text: 1 differences", true).result).toBe("fail");
  expect(classify(0, "", true).result).toBe("fail");
  expect(classify(1, "InfraError: no device", true).result).toBe("infra");
  expect(worst(["pass", "infra", "pass"])).toBe("infra");
  expect(worst(["infra", "fail"])).toBe("fail");
});

it("declares reads and covered files that each match a tracked file, and covers only what it reads", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  }).split("\n");
  for (const [name, suite] of Object.entries(SUITES)) {
    for (const glob of [...readsOf(name), ...suite.covers])
      expect(
        files.some((file) => isCovered(file, [glob])),
        `${name}: ${glob}`,
      ).toBe(true);
    for (const file of files)
      if (isCovered(file, suite.covers))
        expect(
          isCovered(file, readsOf(name)),
          `${name} covers ${file} without reading it`,
        ).toBe(true);
    expect(
      isCovered(suite.script, ownFilesOf(name)),
      `${name} lists its own script among its files`,
    ).toBe(true);
  }
});

const listing: Listing = [
  ["documentation/guide.md", "b1"],
  ["packages/core/src/dom/node.ts", "b2"],
  ["scripts/device-a11y.ts", "b3"],
  ["pnpm-lock.yaml", "b4"],
];
const ios = { node: "v26", xcode: "27.3", runtime: "iOS-27-3" };

function passing(
  unit: string,
  keyed: Partial<Omit<Keyed, "platform">> & {
    platform?: "ios" | "android";
  } = {},
  files = listing,
) {
  const fields = {
    suite: "a11y",
    platform: "ios" as const,
    control: false,
    toolchain: ios,
    env: {},
    ...keyed,
  };
  return {
    ...fields,
    device: "sn-run-1",
    result: "pass" as const,
    args: [],
    seconds: 1,
    tree: "t",
    head: "h",
    at: "",
    keys: { [unit]: keyOf({ ...fields, unit }, files) },
  };
}

function a11y(rows: ReturnType<typeof needs>) {
  return rows
    .filter((row) => row.suite === "a11y" && !row.control)
    .map((row) => [row.platform, row.met]);
}

it("keeps a pass for a commit that leaves the suite's declared reads alone, and asks again when they change", () => {
  const units = Object.keys(SUITES.a11y?.units ?? {});
  const records = units.map((unit) => passing(unit));
  expect(a11y(needs(listing, records, {}))).toEqual([
    ["ios", true],
    ["android", false],
  ]);
  const unrelated: Listing = [
    ...listing.slice(1),
    ["documentation/guide.md", "b9"],
  ];
  expect(a11y(needs(unrelated, records, {}))).toEqual([
    ["ios", true],
    ["android", false],
  ]);
  const engine: Listing = [
    listing[0] ?? ["", ""],
    ["packages/core/src/dom/node.ts", "b9"],
    ...listing.slice(2),
  ];
  expect(a11y(needs(engine, records, {}))).toEqual([
    ["ios", false],
    ["android", false],
  ]);
  const lock: Listing = [...listing.slice(0, 3), ["pnpm-lock.yaml", "b9"]];
  expect(a11y(needs(lock, records, {}))[0]).toEqual(["ios", false]);
});

it("asks again after a toolchain change, and after a change to a variable the suite declares", () => {
  const units = Object.keys(SUITES.a11y?.units ?? {});
  const records = units.map((unit) => passing(unit));
  const newer = {
    ...passing("other", {
      suite: "windows",
      toolchain: { ...ios, xcode: "27.4" },
    }),
    result: "fail" as const,
  };
  expect(a11y(needs(listing, [...records, newer], {}))[0]).toEqual([
    "ios",
    false,
  ]);
  const suite = SUITES.webrtc;
  expect(suite?.env).toContain("SN_WPT_ONLY");
  const webrtc = Object.keys(suite?.units ?? {}).map((unit) =>
    passing(unit, { suite: "webrtc", env: { SN_WPT_ONLY: "" } }),
  );
  const met = (env: NodeJS.ProcessEnv) =>
    needs(listing, webrtc, env).find(
      (row) => row.suite === "webrtc" && row.platform === "ios" && !row.control,
    )?.met;
  expect(met({})).toBe(true);
  expect(met({ SN_WPT_ONLY: "RTCDataChannel-close" })).toBe(false);
});

it("asks for a control only when the suite's own files change", () => {
  const control = passing("*", { control: true });
  const row = (files: Listing) =>
    needs(files, [control], {}).find(
      (each) =>
        each.suite === "a11y" && each.platform === "ios" && each.control,
    )?.met;
  expect(row(listing)).toBe(true);
  expect(
    row([
      listing[0] ?? ["", ""],
      ["packages/core/src/dom/node.ts", "b9"],
      ...listing.slice(2),
    ]),
  ).toBe(true);
  expect(
    row([
      ...listing.slice(0, 2),
      ["scripts/device-a11y.ts", "b9"],
      ...listing.slice(3),
    ]),
  ).toBe(false);
});

it("names each toolchain difference from the proven set", () => {
  const node = `v${readFileSync(".node-version", "utf8").trim()}`;
  const proven = {
    node,
    hermes: "any",
    xcode: "Xcode 27.3 Build version 27C47",
    runtime: "com.apple.CoreSimulator.SimRuntime.iOS-27-3",
  };
  expect(differences("sn-ios", proven)).toEqual([]);
  expect(
    differences("sn-ios", {
      ...proven,
      xcode: "Xcode 27.4 Build version 27D1",
    }),
  ).toEqual([
    "xcode is Xcode 27.4 Build version 27D1, proven Xcode 27.3 Build version 27C47",
  ]);
  expect(differences("sn-fake", proven)).toHaveLength(1);
});

it("asks only for the flows of the app a head changes, and counts shards together", () => {
  const all = Object.keys(SUITES["a11y-apps"]?.units ?? {});
  const feed = `${appFlows.feed?.app ?? ""}/main.ts`;
  const files: Listing = [...listing, [feed, "f1"]];
  const keyed = { suite: "a11y-apps", platform: "android" as const };
  const android = (
    changed: Listing,
    records: Array<ReturnType<typeof passing>>,
  ) =>
    needs(changed, records, {}).find(
      (row) =>
        row.suite === "a11y-apps" && row.platform === "android" && !row.control,
    );
  const everything = all.map((unit) => passing(unit, keyed, files));
  expect(android(files, everything)?.met).toBe(true);
  expect(android([...listing, [feed, "f2"]], everything)?.missing).toEqual([
    "feed",
  ]);
  const [first = [], second = []] = plan(
    ["a11y-apps"],
    ["sn-ios", "sn-ios"],
    [],
    false,
  ).map(([, steps]) => steps[0]?.args ?? []);
  expect(new Set([...first, ...second])).toEqual(new Set(all));
  expect(first.length).toBeGreaterThan(0);
  const corpus = all.filter((unit) => unit.startsWith("corpus-"));
  expect(
    corpus.every((unit) => first.includes(unit)) ||
      corpus.every((unit) => second.includes(unit)),
  ).toBe(true);
  const halves = (units: Array<string>) =>
    units.map((unit) => passing(unit, keyed, files));
  expect(android(files, [...halves(first), ...halves(second)])?.met).toBe(true);
  expect(android(files, halves(first))?.missing).toEqual(second);
  expect(
    plan(["a11y-apps"], ["sn-android", "sn-android-2"], [], true).map(
      ([device, steps]) => [device, steps.map((step) => step.args)],
    ),
  ).toEqual([
    ["sn-android", [[]]],
    ["sn-android-2", []],
  ]);
});

it("splits the apps suite across the devices it's given, one app per unit, so each shard fits a device job", () => {
  const shards = plan(["apps"], ["sn-ios", "sn-ios", "sn-ios"], [], false).map(
    ([, steps]) => steps[0]?.args ?? [],
  );
  expect(shards.every((each) => each.length > 0)).toBe(true);
  expect(new Set(shards.flat())).toEqual(
    new Set(Object.keys(SUITES.apps?.units ?? {})),
  );
  expect(SUITES.apps?.units?.feed?.[0]).toBe("apps/feed/**");
  expect(SUITES.apps?.units?.feed).toContain("packages/push/**");
  expect(SUITES.apps?.units?.angular?.[0]).toBe("frameworks/angular/**");
});

it("stops waiting soon after the device reports an uncaught error, instead of the whole wait", async () => {
  const started = Date.now();
  let isReported = false;
  setTimeout(() => {
    isReported = true;
  }, 300);
  const isDone = await isEventually(() => false, 60_000, {
    hasFailed: () => isReported,
    grace: 500,
  });
  expect(isDone).toBe(false);
  expect(Date.now() - started).toBeLessThan(5000);
});

it("passes a stop signal on to the device runs it started, so stopping the runner leaves nothing running", async () => {
  const script = `
    import { spawn } from "node:child_process";
    import { forwardSignals } from ${JSON.stringify(path.join(root, "scripts/device-run.ts"))};
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    forwardSignals([child]);
    console.log(child.pid);
    child.on("close", () => process.exit(0));
  `;
  const runner = spawn(
    process.execPath,
    ["--input-type=module", "-e", script],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const pid = await new Promise<number>((resolve) => {
    runner.stdout.once("data", (chunk: Uint8Array) => {
      resolve(Number(String(chunk).trim()));
    });
  });
  runner.kill("SIGTERM");
  await new Promise((resolve) => {
    runner.once("close", resolve);
  });
  await delay(500);
  expect(() => process.kill(pid, 0)).toThrow();
});

it("spreads units that share no inputs across every shard", () => {
  expect(
    shard(["a", "b", "c", "d"], { a: [], b: [], c: [], d: [] }, 2),
  ).toEqual([
    ["a", "c"],
    ["b", "d"],
  ]);
  expect(Object.keys(SUITES.a11y?.units ?? {}).length).toBeGreaterThan(20);
});

it("exits 2 for an unknown suite, apart from infrastructure's 75", () => {
  let status = 0;
  try {
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "device-run.ts"), "nope"],
      { stdio: "pipe" },
    );
  } catch (error) {
    status = (error as { status: number }).status;
  }
  expect(status).toBe(2);
});

function ran(suite: string, seconds: number) {
  return {
    suite,
    device: "sn-ios",
    platform: "ios" as const,
    result: "pass" as const,
    control: false,
    args: [],
    seconds,
    toolchain: {},
    env: {},
    tree: "t",
    head: "h",
    at: "",
  };
}

it("gives a scheduled device run a limit of 1.5 times each suite's measured median, or its declared minutes, plus the most a recent run on that platform took above its median, within the device class's default and ceiling, so job 1299's four suites on sn-ios get more than 2400 s", () => {
  const records = [
    ...[2274, 2200, 2300].map((seconds) => ran("apps", seconds)),
    ...[1016, 1062].map((seconds) => ran("a11y-apps", seconds)),
    ...[97, 81, 627].map((seconds) => ran("selection", seconds)),
  ];
  const steps = ["apps", "a11y-apps", "webrtc", "selection"].map((suite) => ({
    suite,
    args: [],
  }));
  const job1299 = limitOf(steps, "ios", false, records);
  expect(job1299.seconds).toBe(
    Math.ceil(1.5 * (2274 + 1016 + 1800 + 97)) + 530,
  );
  expect(job1299.why).toContain("webrtc 1800 s declared");
  expect(job1299.why).toContain("selection 97 s measured");
  expect(job1299.why).toContain("plus 530 s");
  expect(
    limitOf([{ suite: "selection", args: [] }], "ios", false, records.slice(6))
      .seconds,
  ).toBe(1200);
  expect(
    limitOf([...steps, ...steps, ...steps, ...steps], "ios", false, records)
      .seconds,
  ).toBe(14_400);
  expect(limitOf(steps, "android", false, records).seconds).toBe(
    Math.ceil(1.5 * (60 + 40 + 30 + 30) * 60),
  );
});

it("names each suite a device run left without a result as INFRASTRUCTURE, with the scheduler's timeout as its reason, and the control that leaves them unnamed shows none", () => {
  const run = {
    outcomes: [{ ...ran("apps", 2274), args: [] }],
    code: 75,
    failure:
      "scheduler: job 1299 on karger timed out after 2400 s, its cold-run limit, since its checkout had no build stamp, in apps; stopping it as an infrastructure failure\n",
  };
  const names = ["apps", "a11y-apps", "webrtc", "selection"];
  expect(unfinished("sn-ios", names, run)).toEqual(
    ["a11y-apps", "webrtc", "selection"].map(
      (name) =>
        `suite ${name} on sn-ios: INFRASTRUCTURE (no result: job 1299 on karger timed out after 2400 s)`,
    ),
  );
  vi.stubEnv("NATIVIUM_SCHEDULER_PLANT", "unnamed-unfinished-suites");
  try {
    expect(unfinished("sn-ios", names, run)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});
