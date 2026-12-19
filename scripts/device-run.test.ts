import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it } from "vitest";
import { classify, needs, plan, shard, worst } from "./device-run.ts";
import { CANARY, inputsOf, SUITES } from "./device-suites.ts";
import { isEventually } from "./device.ts";
import { differences } from "./toolchain.ts";

const root = path.resolve(import.meta.dirname, "..");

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

it("declares inputs and covered files that each match a tracked file, and covers only what triggers it", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  }).split("\n");
  for (const [name, suite] of Object.entries(SUITES))
    for (const glob of [...inputsOf(name), ...suite.covers])
      expect(
        files.some((file) => path.matchesGlob(file, glob)),
        `${name}: ${glob}`,
      ).toBe(true);
  for (const [name, suite] of Object.entries(SUITES))
    for (const file of files)
      if (suite.covers.some((glob) => path.matchesGlob(file, glob)))
        expect(
          inputsOf(name).some((glob) => path.matchesGlob(file, glob)),
          `${name} covers ${file} without rerunning when it changes`,
        ).toBe(true);
  for (const [name, suite] of Object.entries(SUITES))
    expect(
      inputsOf(name).some((glob) => path.matchesGlob(suite.script, glob)),
      `${name} lists its own script as an input`,
    ).toBe(true);
});

it("asks for a pass on the head's tree for every platform of a suite whose inputs changed", () => {
  const changed = ["hosts/ios/Sources/Nativium/Accessibility.swift"];
  const pass = {
    suite: "a11y",
    device: "sn-run-1",
    platform: "ios" as const,
    result: "pass" as const,
    control: false,
    args: [],
    seconds: 1,
    toolchain: {},
    head: "h",
    at: "",
  };
  const a11y = (rows: ReturnType<typeof needs>) =>
    rows.filter((row) => row.suite === "a11y");
  expect(new Set(needs(changed, "t", []).map((row) => row.suite))).toEqual(
    new Set(["a11y", "a11y-apps", "apps"]),
  );
  const units = Object.keys(SUITES.a11y?.units ?? {});
  expect(a11y(needs(changed, "t", []))).toEqual([
    {
      suite: "a11y",
      platform: "ios",
      control: false,
      missing: units,
      met: false,
    },
    {
      suite: "a11y",
      platform: "android",
      control: false,
      missing: units,
      met: false,
    },
  ]);
  expect(
    a11y(
      needs(changed, "t", [
        { ...pass, tree: "t" },
        { ...pass, platform: "android", tree: "older" },
      ]),
    ).map((row) => row.met),
  ).toEqual([true, false]);
  expect(
    a11y(needs(changed, "t", [{ ...pass, tree: "t", args: ["text"] }])).map(
      (row) => row.met,
    ),
  ).toEqual([false, false]);
  expect(needs(["README.md"], "t", [])).toEqual([]);
});

it("asks for a control run when a head changes the suite itself", () => {
  const rows = needs(["scripts/device-a11y.ts"], "t", []);
  expect(rows.filter((row) => row.control).map((row) => row.suite)).toEqual([
    "a11y",
    "a11y",
    "a11y-apps",
    "a11y-apps",
  ]);
  expect(
    needs(["scripts/device.ts"], "t", []).map(
      (row) => `${row.suite}${row.control ? " control" : ""} ${row.platform}`,
    ),
  ).toEqual([
    `${CANARY} ios`,
    `${CANARY} control ios`,
    `${CANARY} android`,
    `${CANARY} control android`,
  ]);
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
  const record = {
    suite: "a11y-apps",
    device: "sn-android",
    platform: "android" as const,
    result: "pass" as const,
    control: false,
    seconds: 1,
    toolchain: {},
    head: "h",
    at: "",
    tree: "t",
  };
  const android = (rows: ReturnType<typeof needs>) =>
    rows.find((row) => row.suite === "a11y-apps" && row.platform === "android");
  expect(android(needs(["apps/feed/main.ts"], "t", []))?.missing).toEqual([
    "feed",
  ]);
  expect(
    android(needs(["apps/feed/main.ts"], "t", [{ ...record, args: ["feed"] }]))
      ?.met,
  ).toBe(true);
  const all = Object.keys(SUITES["a11y-apps"]?.units ?? {});
  const changed = ["tools/oracle/platform/a11y-apps-android.json"];
  expect(android(needs(changed, "t", []))?.missing).toEqual(all);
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
  expect(
    android(
      needs(changed, "t", [
        { ...record, args: first },
        { ...record, args: second },
      ]),
    )?.met,
  ).toBe(true);
  expect(
    android(needs(changed, "t", [{ ...record, args: first }]))?.missing,
  ).toEqual(second);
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
  expect(SUITES.apps?.units?.feed).toEqual(["apps/feed/**"]);
  expect(SUITES.apps?.units?.angular).toEqual(["frameworks/angular/**"]);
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
