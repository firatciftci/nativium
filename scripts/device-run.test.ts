import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { appFlows } from "#oracle/a11y-pages";
import type { Keyed, Listing } from "./device-keys.ts";
import { isCovered } from "./areas.ts";
import { keyOf, suiteEnvironment, unitsOf } from "./device-keys.ts";
import {
  chainsOf,
  classify,
  devAppFolders,
  forwardedEnv,
  holdBuildSlot,
  idleDevices,
  jobCommand,
  jobsOf,
  leasedCommand,
  limitOf,
  missingPaths,
  needLines,
  needs,
  notRunNote,
  phoneEnv,
  plan,
  plantedRepeat,
  refusedOnPhones,
  registerDevice,
  releasePhone,
  seriesCheckout,
  seriesJobs,
  seriesSummary,
  shard,
  showPanel,
  snapshotCommit,
  targetEnv,
  targetNote,
  unfinished,
  unknownUnits,
  unreachedEnv,
  worst,
} from "./device-run.ts";
import { ownFilesOf, readsOf, SUITES, unitNames } from "./device-suites.ts";
import { isEventually, ranUnits, suiteExit } from "./device.ts";
import { allExpectations, EXPECTATIONS } from "./expectations.ts";
import { daemonJvm, differences } from "./toolchain.ts";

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
  expect(classify(0, "control detected: x", true).result).toBe("fail");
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
    passing(unit, {
      suite: "webrtc",
      env: { SN_WPT_ONLY: "", SN_WPT_RESOURCES: "" },
    }),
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

it("names the JDK Gradle resolved for its daemon, and a daemon JDK other than the proven one", () => {
  const listed = [
    " + Azul Zulu JDK 8 (1.8.0_472-b08)",
    "     | Location:           /jdks/zulu-8",
    "     | Language Version:   8",
    "     | Vendor:             Azul Zulu",
    "     | Detected by:        environment variable 'JAVA_HOME'",
    "",
    " + Eclipse Temurin JDK 21 (21.0.9+10)",
    "     | Location:           /home/me/.gradle/jdks/eclipse_adoptium-21-amd64-linux.2",
    "     | Language Version:   21",
    "     | Vendor:             Eclipse Temurin",
    "     | Detected by:        Current JVM",
  ].join("\n");
  expect(daemonJvm(listed)).toEqual({
    jdk: "Eclipse Temurin 21",
    jdkHome: "/home/me/.gradle/jdks/eclipse_adoptium-21-amd64-linux.2",
  });
  const node = `v${readFileSync(".node-version", "utf8").trim()}`;
  const image =
    "google/sdk_gphone64_x86_64/emu64xa:17/CE2A.260420.051.A3/16571990:userdebug/dev-keys";
  expect(
    differences("sn-android", { node, image, jdk: "Azul Zulu 8" }),
  ).toEqual(["jdk is Azul Zulu 8, proven Eclipse Temurin 21"]);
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
    unmeasured,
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
    plan(
      ["a11y-apps"],
      ["sn-android", "sn-android-2"],
      [],
      true,
      unmeasured,
    ).map(([device, steps]) => [device, steps.map((step) => step.args)]),
  ).toEqual([
    ["sn-android", [[]]],
    ["sn-android-2", [[]]],
  ]);
});

it("runs a suite without units on every device it's given, and names a device that is left with nothing to run", () => {
  const both = plan(
    ["typing"],
    ["sn-ios", "sn-ios-26", "sn-android"],
    [],
    false,
    unmeasured,
  );
  const step = { suite: "typing", args: [] };
  expect(both).toEqual([
    ["sn-ios", [step]],
    ["sn-ios-26", [step]],
    ["sn-android", [step]],
  ]);
  expect(idleDevices(both)).toEqual([]);
  const { status, stderr } = spawnSync(
    process.execPath,
    [
      "scripts/device-run.ts",
      "apps",
      "--on",
      "sn-ios,sn-ios-26",
      "--",
      "counter",
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_CLI: "/nonexistent" },
    },
  );
  expect(status).toBe(2);
  expect(stderr).toMatch(/^sn-ios-26: INFRASTRUCTURE \(nothing to run/m);
});

it("keys and checks a control by the unit its fault is planted in, so the a11y-apps control may read the feed app", () => {
  expect(unitsOf("a11y-apps", [], true, "ios")).toEqual(["feed"]);
  expect(SUITES["a11y-apps"]?.units?.feed?.[0]).toBe("apps/feed/**");
  expect(unitsOf("a11y", [], true, "ios")).toEqual(["*"]);
  expect(unitsOf("a11y-apps", ["notes"], false, "ios")).toEqual(["notes"]);
});

it("splits the apps suite across the devices it's given, one app per unit, so each shard fits a device job", () => {
  const shards = plan(
    ["apps"],
    ["sn-ios", "sn-ios", "sn-ios"],
    [],
    false,
    unmeasured,
  ).map(([, steps]) => steps[0]?.args ?? []);
  expect(shards.every((each) => each.length > 0)).toBe(true);
  expect(new Set(shards.flat())).toEqual(
    new Set(Object.keys(SUITES.apps?.units ?? {})),
  );
  expect(SUITES.apps?.units?.feed?.[0]).toBe("apps/feed/**");
  expect(SUITES.apps?.units?.feed).toContain("packages/push/**");
  expect(SUITES.apps?.units?.angular?.[0]).toBe("frameworks/angular/**");
});

function measured(suite: string, platform: string): number | null {
  return suite === "apps" && platform === "ios" ? 60 : null;
}

function unmeasured(): null {
  return null;
}

it("splits a suite into as many device jobs as its measured time per unit needs to fit half the run limit, spread over the devices it's given", () => {
  const units = Object.keys(SUITES.apps?.units ?? {});
  const one = plan(["apps"], ["sn-ios"], [], false, measured);
  const shards = one[0]?.[1] ?? [];
  expect(shards).toHaveLength(Math.ceil((units.length * 60) / 600));
  expect(new Set(shards.flatMap((step) => step.args))).toEqual(new Set(units));
  expect(jobsOf(one).map((job) => job[2])).toEqual(
    shards.map((_, index) => index % 2),
  );
  const two = plan(
    ["apps"],
    ["sn-android", "sn-android-2"],
    [],
    false,
    measured,
  );
  expect(two.map(([, steps]) => steps.length)).toEqual([1, 1]);
  expect(plan(["apps"], ["sn-ios"], [], true, measured)[0]?.[1]).toHaveLength(
    1,
  );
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

it("stops launching on a stop signal, ends the jobs it started, and exits with the signal's status", async () => {
  const script = `
    import { spawn } from "node:child_process";
    import { runChains, stopper } from ${JSON.stringify(path.join(root, "scripts/device-run.ts"))};
    const stop = stopper();
    await runChains([[0, 1, 2], [3]], async (index) => {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      stop.track(child);
      console.log(\`launched \${index} \${child.pid}\`);
      await new Promise((resolve) => child.once("close", resolve));
    }, stop);
    process.exit(stop.stopped() == null ? 0 : 143);
  `;
  const runner = spawn(
    process.execPath,
    ["--input-type=module", "-e", script],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let output = "";
  runner.stdout.on("data", (chunk: Uint8Array) => {
    output += String(chunk);
  });
  await isEventually(() => output.split("\n").length > 2, 60_000);
  runner.kill("SIGTERM");
  const code = await new Promise<number | null>((resolve) => {
    runner.once("close", resolve);
  });
  const launched = output.trim().split("\n");
  expect(code).toBe(143);
  expect(
    launched
      .map((line) => line.split(" ", 2)[1] ?? "")
      .toSorted((first, second) => first.localeCompare(second)),
  ).toEqual(["0", "3"]);
  for (const line of launched)
    expect(() => process.kill(Number(line.split(" ", 3)[2]), 0)).toThrow();
}, 90_000);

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

it("submits each device's shard as a scheduler device job that leases that device by name", () => {
  const steps = [{ suite: "selection", args: [] }];
  const command = jobCommand("sn-ios", steps, true);
  expect(command.slice(0, 9)).toEqual([
    "run",
    "--class",
    "device",
    "--device",
    "sn-ios",
    "--here",
    "--mem",
    "4500",
    "--limit",
  ]);
  expect(command[command.indexOf("--limit") + 1]).toBe("1200");
  expect(command).toContain(`SN_DEVICE_PLAN=${JSON.stringify(steps)}`);
  expect(command.slice(command.indexOf("--"))).toEqual([
    "--",
    "node",
    "scripts/device-run.ts",
    "--leased",
    "--control",
  ]);
  expect(jobCommand("sn-android-2", steps, false)).toContain("7300");
  const limited = jobCommand("sn-ios", steps, false, {
    plant: "",
    limit: 8311,
  });
  expect(limited[limited.indexOf("--limit") + 1]).toBe("8311");
  vi.stubEnv("NATIVIUM_SCHEDULER_PLANT", "device-default-limit");
  try {
    expect(
      jobCommand("sn-ios", steps, false, { plant: "", limit: 8311 }),
    ).not.toContain("--limit");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("runs the build Mac's emulator as a job in that Mac's one build slot, and tells the job which emulator it holds", () => {
  const steps = [{ suite: "typing", args: [] }];
  const command = jobCommand("sn-android-serok", steps, false);
  expect(command.slice(0, 8)).toEqual([
    "run",
    "--class",
    "device",
    "--dim",
    "role=build",
    "--here",
    "--mem",
    "7300",
  ]);
  expect(command).not.toContain("--device");
  expect(command.slice(command.indexOf("--"))).toEqual([
    "--",
    "node",
    "scripts/device-run.ts",
    "--leased",
    "--on",
    "sn-android-serok",
  ]);
  const single = leasedCommand("sn-android-serok", ["true"]);
  expect(single.slice(3, 8)).toEqual([
    "--dim",
    "role=build",
    "--here",
    "--mem",
    "7300",
  ]);
  expect(single.slice(single.indexOf("--"))).toEqual([
    "--",
    "node",
    "scripts/device-run.ts",
    "--leased",
    "--on",
    "sn-android-serok",
    "--",
    "true",
  ]);
});

it("holds the build Mac's emulator only inside a job, whose cleanup stops it whatever ends the job, and uses an adb server of its own", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "slot-home-"));
  mkdirSync(path.join(home, ".config/nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config/nativium/emu-sn-android-serok.env"),
    "PORT=5676\n",
  );
  const cleanup = path.join(home, "cleanup");
  const outside: NodeJS.ProcessEnv = {};
  holdBuildSlot("sn-android-serok", outside, home);
  expect(outside).toEqual({});
  const other = { NATIVIUM_JOB_CLEANUP: cleanup };
  holdBuildSlot("sn-android", other, home);
  expect(other).toEqual({ NATIVIUM_JOB_CLEANUP: cleanup });
  const inside: NodeJS.ProcessEnv = {
    NATIVIUM_JOB_CLEANUP: cleanup,
    NATIVIUM_SCHEDULER_DEVICES: "",
  };
  holdBuildSlot("sn-android-serok", inside, home);
  expect(inside.NATIVIUM_SCHEDULER_DEVICES).toBe("sn-android-serok");
  expect(inside.ANDROID_ADB_SERVER_PORT).toBe("15037");
  expect(readFileSync(cleanup, "utf8")).toBe(
    `'${path.join(home, ".local/bin/sn-emu-run")}' stop sn-android-serok\n`,
  );
});

it("refuses to run suites outside a scheduler job that leases exactly one device", () => {
  let failure = { status: 0, stderr: "" };
  try {
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "device-run.ts"), "--leased"],
      {
        stdio: "pipe",
        encoding: "utf8",
        env: { ...process.env, NATIVIUM_SCHEDULER_DEVICES: "" },
      },
    );
  } catch (error) {
    failure = error as { status: number; stderr: string };
  }
  expect(failure.status).toBe(2);
  expect(failure.stderr).toMatch(/NATIVIUM_SCHEDULER_DEVICES/);
});

it("registers the device it prepared with the job, and as its cleanup the clone's delete, which passes once the clone is gone, or the uninstall of every test app and port reverse on the emulator", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-job-"));
  const env = {
    NATIVIUM_JOB_DEVICES: path.join(folder, "devices"),
    NATIVIUM_JOB_CLEANUP: path.join(folder, "cleanup"),
  };
  writeFileSync(env.NATIVIUM_JOB_DEVICES, "");
  writeFileSync(env.NATIVIUM_JOB_CLEANUP, "");
  registerDevice({ udid: "U1", serial: undefined }, env);
  const bin = path.join(folder, "bin");
  registerDevice(
    { udid: undefined, serial: "emulator-5584" },
    env,
    path.join(bin, "adb"),
  );
  expect(readFileSync(env.NATIVIUM_JOB_DEVICES, "utf8")).toBe(
    "ios U1\nandroid emulator-5584\n",
  );
  const cleanup = readFileSync(env.NATIVIUM_JOB_CLEANUP, "utf8").split("\n");
  mkdirSync(bin);
  const clone = path.join(folder, "U1");
  writeFileSync(clone, "");
  writeFileSync(
    path.join(bin, "xcrun"),
    `#!/bin/sh\ncase "$2" in\n  list) [ -e ${clone} ] && echo "    sn-run-1 (U1) (Booted)" ;;\n  shutdown) [ -e ${clone} ] || exit 1 ;;\n  delete) [ -e ${clone} ] || exit 1; echo "delete $3" >> ${path.join(folder, "simctl")}; rm ${clone} ;;\nesac\n`,
    { mode: 0o755 },
  );
  for (let run = 0; run < 2; run += 1)
    execFileSync("/bin/sh", ["-c", cleanup.at(-2) ?? ""], {
      env: { PATH: `${bin}:/usr/bin:/bin` },
    });
  expect(readFileSync(path.join(folder, "simctl"), "utf8")).toBe("delete U1\n");
  writeFileSync(
    path.join(bin, "adb"),
    `#!/bin/sh\nif [ "$3" = shell ]; then printf 'package:dev.nativium.devapp.lab\\r\\npackage:com.android.settings\\r\\npackage:com.example.todo\\r\\n'; else echo "$@" >> ${path.join(folder, "calls")}; fi\n`,
    { mode: 0o755 },
  );
  for (const command of cleanup.slice(0, 2))
    execFileSync("/bin/sh", ["-c", command], {
      env: { PATH: "/usr/bin:/bin" },
    });
  expect(readFileSync(path.join(folder, "calls"), "utf8")).toBe(
    "-s emulator-5584 uninstall dev.nativium.devapp.lab\n-s emulator-5584 uninstall com.example.todo\n-s emulator-5584 reverse --remove-all\n",
  );
});

it("queues an emulator's app uninstall and port reverse ahead of the emulator's stop, which its boot queued first", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-job-"));
  const env = {
    NATIVIUM_JOB_DEVICES: path.join(folder, "devices"),
    NATIVIUM_JOB_CLEANUP: path.join(folder, "cleanup"),
  };
  writeFileSync(env.NATIVIUM_JOB_DEVICES, "");
  writeFileSync(env.NATIVIUM_JOB_CLEANUP, "stop the emulator\n");
  registerDevice({ udid: undefined, serial: "emulator-5584" }, env, "adb");
  const cleanup = readFileSync(env.NATIVIUM_JOB_CLEANUP, "utf8")
    .trimEnd()
    .split("\n");
  expect(cleanup).toHaveLength(3);
  expect(cleanup[0]).toMatch(/uninstall/);
  expect(cleanup[1]).toMatch(/reverse --remove-all/);
  expect(cleanup[2]).toBe("stop the emulator");
});

it("ends a leased Android job as infrastructure, naming each pinned SDK package its host lacks, before it boots anything", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "device-home-"));
  const sdk = mkdtempSync(path.join(os.tmpdir(), "device-sdk-"));
  execFileSync("mkdir", ["-p", path.join(home, ".config/nativium")]);
  writeFileSync(
    path.join(home, ".config/nativium/emu-sn-android.env"),
    "PORT=5584\n",
  );
  let failure = { status: 0, stdout: "" };
  try {
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, "device-run.ts"), "--leased"],
      {
        stdio: "pipe",
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: home,
          PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
          ANDROID_HOME: sdk,
          NATIVIUM_SCHEDULER_DEVICES: "sn-android",
        },
      },
    );
  } catch (error) {
    failure = error as { status: number; stdout: string };
  }
  expect(failure.status).toBe(75);
  expect(failure.stdout).toMatch(
    /InfraError: .*platforms;android-37\.0, ndk;30\.0\.16248370, cmake;4\.1\.2/,
  );
});

it("runs each suite on each device as its own job within the device class's 20 minutes, using at most as many checkouts as the device runs at once", () => {
  const a = { suite: "a", args: [] };
  const b = { suite: "b", args: [] };
  const c = { suite: "c", args: [] };
  expect(
    jobsOf([
      ["sn-ios", [a, b, c]],
      ["sn-android", [a, b]],
    ]),
  ).toEqual([
    ["sn-ios", [a], 0],
    ["sn-ios", [b], 1],
    ["sn-ios", [c], 0],
    ["sn-android", [a], 0],
    ["sn-android", [b], 0],
  ]);
});

it("leases a phone from the line the worker wrote before the job started, naming it to the suite by its serial or UDID as the CLI lists it, and a simulator or emulator when there is none", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-phone-"));
  const devices = path.join(folder, "devices");
  writeFileSync(devices, "ios PHONE1\n");
  expect(phoneEnv("sn-iphone-11", { NATIVIUM_JOB_DEVICES: devices })).toEqual({
    SN_DEVICE: "PHONE1",
    SN_PLATFORM: "ios",
    SN_PHONE: "PHONE1",
  });
  writeFileSync(devices, "android PIXEL1\n");
  expect(phoneEnv("sn-pixel-6a", { NATIVIUM_JOB_DEVICES: devices })).toEqual({
    SN_DEVICE: "PIXEL1",
    SN_PLATFORM: "android",
    SN_PHONE: "PIXEL1",
    ANDROID_SERIAL: "PIXEL1",
  });
  writeFileSync(devices, "");
  expect(phoneEnv("sn-ios", { NATIVIUM_JOB_DEVICES: devices })).toBeNull();
  expect(phoneEnv("sn-ios", {})).toBeNull();
});

it("builds a device job's apps for its own device only: the simulator's or the phone's SDK on iOS, which reaches the suite, and one ABI on Android", () => {
  const simulator = targetEnv("ios", "iphonesimulator");
  expect(simulator).toEqual({
    SN_TARGET: "iphonesimulator",
    NATIVIUM_IOS_SDK: "iphonesimulator",
  });
  expect(
    suiteEnvironment("apps", { ...simulator, NATIVIUM_UNDECLARED: "1" }),
  ).toEqual({ NATIVIUM_IOS_SDK: "iphonesimulator" });
  expect(targetEnv("ios", "iphoneos").NATIVIUM_IOS_SDK).toBe("iphoneos");
  expect(targetNote("x86_64")).toBe(" (built for x86_64)");
  expect(targetNote(undefined)).toBe("");
  const emulator = targetEnv("android", "x86_64");
  expect(emulator).toEqual({
    SN_TARGET: "x86_64",
    ORG_GRADLE_PROJECT_nativiumAbis: "x86_64",
  });
  expect(suiteEnvironment("apps", emulator)).toEqual({
    ORG_GRADLE_PROJECT_nativiumAbis: "x86_64",
  });
});

it("refuses to run a suite on a phone unless the suite names that phone, since the phones hold the owner's own apps, and places it on the other devices given instead", () => {
  expect(
    refusedOnPhones(["selection", "paint"], ["sn-pixel-6a", "sn-iphone-11"]),
  ).toEqual([
    "selection on sn-pixel-6a",
    "paint on sn-pixel-6a",
    "selection on sn-iphone-11",
    "paint on sn-iphone-11",
  ]);
  expect(
    refusedOnPhones(["selection", "apps"], ["sn-android", "sn-pixel-6a"]),
  ).toEqual([]);
  const suites = {
    verify: { ...SUITES.selection!, phones: { android: "sn-pixel-6a" } },
  };
  expect(
    refusedOnPhones(["verify"], ["sn-pixel-6a", "sn-iphone-11"], suites),
  ).toEqual(["verify on sn-iphone-11"]);
  expect(refusedOnPhones(["selection"], ["sn-ios", "sn-android"])).toEqual([]);
});

function darkPanel(folder: string): string {
  const adb = path.join(folder, "adb");
  const panel = path.join(folder, "panel");
  writeFileSync(panel, "off");
  writeFileSync(
    adb,
    `#!/bin/sh\nshift 2\necho "$*" >> ${path.join(folder, "calls")}\ncase "$*" in\n  "shell cmd display power-reset 0") echo on > ${panel} ;;\n  "shell cmd display power-off 0") echo off > ${panel} ;;\n  "exec-out screencap") printf '\\002\\000\\000\\000\\001\\000\\000\\000\\001\\000\\000\\000\\001\\000\\000\\000'; if grep -q on ${panel}; then printf '\\000\\000\\000\\377\\000\\200\\000\\377'; else printf '\\000\\000\\000\\377\\000\\000\\000\\377'; fi ;;\nesac\n`,
    { mode: 0o755 },
  );
  return adb;
}

it("powers the panel of a phone whose config keeps it off back to its proper state for the lease, checks the screencap isn't black, and powers it off at release", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-panel-"));
  const adb = darkPanel(folder);
  const cleanup = path.join(folder, "cleanup");
  writeFileSync(cleanup, "");
  showPanel("sn-pixel-6a", "PIXEL1", { NATIVIUM_JOB_CLEANUP: cleanup }, adb);
  expect(readFileSync(path.join(folder, "calls"), "utf8")).toBe(
    "shell cmd display power-reset 0\nexec-out screencap\n",
  );
  for (const command of readFileSync(cleanup, "utf8").trimEnd().split("\n"))
    execFileSync("/bin/sh", ["-c", command]);
  expect(readFileSync(path.join(folder, "panel"), "utf8")).toBe("off\n");
  writeFileSync(path.join(folder, "calls"), "");
  showPanel("sn-iphone-11", "PHONE1", { NATIVIUM_JOB_CLEANUP: cleanup }, adb);
  expect(readFileSync(path.join(folder, "calls"), "utf8")).toBe("");
});

it("uninstalls every app of ours from an Android phone at the end of its lease, except the phone's keep list", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-release-"));
  const adb = path.join(folder, "adb");
  writeFileSync(
    adb,
    `#!/bin/sh\nshift 2\necho "$*" >> ${path.join(folder, "calls")}\ncase "$*" in\n  "shell pm list packages") printf 'package:dev.nativium.devapp\\r\\npackage:com.google.android.gm\\r\\npackage:dev.nativium.verify\\r\\npackage:com.example.todo\\r\\n' ;;\nesac\n`,
    { mode: 0o755 },
  );
  const cleanup = path.join(folder, "cleanup");
  writeFileSync(cleanup, "");
  const keep = { "sn-pixel-6a": ["dev.nativium.verify"] };
  releasePhone(
    "sn-pixel-6a",
    "PIXEL1",
    { NATIVIUM_JOB_CLEANUP: cleanup },
    adb,
    keep,
  );
  for (const command of readFileSync(cleanup, "utf8").trimEnd().split("\n"))
    execFileSync("/bin/sh", ["-c", command]);
  expect(
    readFileSync(path.join(folder, "calls"), "utf8").trimEnd().split("\n"),
  ).toEqual([
    "shell pm list packages",
    "uninstall dev.nativium.devapp",
    "uninstall com.example.todo",
    "reverse --remove-all",
  ]);
});

it("fails a lease whose panel stays off, naming the black frame, and still queues the power-off", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-panel-"));
  const adb = darkPanel(folder);
  const cleanup = path.join(folder, "cleanup");
  writeFileSync(cleanup, "");
  expect(() =>
    showPanel(
      "sn-pixel-6a",
      "PIXEL1",
      { NATIVIUM_JOB_CLEANUP: cleanup, NATIVIUM_SCHEDULER_PLANT: "panel-off" },
      adb,
      0,
    ),
  ).toThrow(/sn-pixel-6a's screencap is black/);
  expect(readFileSync(path.join(folder, "calls"), "utf8")).toBe(
    "exec-out screencap\n".repeat(5),
  );
  expect(readFileSync(cleanup, "utf8")).toMatch(/cmd display power-off 0/);
});

it("builds before boot the dev app of each app that a step's units or reads name", () => {
  expect(devAppFolders([{ suite: "selection", args: [] }])).toEqual([
    "",
    "apps/lab",
  ]);
  expect(devAppFolders([{ suite: "apps", args: ["notes"] }])).toEqual([
    "",
    "apps/notes",
  ]);
  expect(
    devAppFolders([
      { suite: "windows", args: [] },
      { suite: "wasm", args: [] },
    ]),
  ).toEqual(["", "apps/counter"]);
  expect(devAppFolders([])).toEqual([""]);
});

it("submits a phone's job by the phone's own platform, one at a time", () => {
  const step = { suite: "selection", args: [] };
  expect(jobCommand("sn-pixel-6a", [step], false)).toContain("5500");
  expect(jobCommand("sn-iphone-11", [step], false)).toContain("4500");
  expect(jobsOf([["sn-iphone-11", [step, step]]]).map((job) => job[2])).toEqual(
    [0, 0],
  );
});

it("submits any command as a device job on one device, and runs it inside the job with that device leased", () => {
  expect(
    leasedCommand("sn-android", ["node", "scripts/corpus.ts", "android"]),
  ).toEqual([
    "run",
    "--class",
    "device",
    "--device",
    "sn-android",
    "--here",
    "--mem",
    "7300",
    "--limit",
    "1200",
    "--label",
    "sn-android node scripts/corpus.ts android",
    "--",
    "node",
    "scripts/device-run.ts",
    "--leased",
    "--",
    "node",
    "scripts/corpus.ts",
    "android",
  ]);
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-leased-"));
  const devices = path.join(folder, "devices");
  writeFileSync(devices, "ios PHONE1\n");
  const ran = spawnSync(
    process.execPath,
    [
      "scripts/device-run.ts",
      "--leased",
      "--",
      "sh",
      "-c",
      'echo "$SN_DEVICE $SN_PHONE $NATIVIUM_IOS_SDK"; exit 3',
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_DEVICES: "sn-iphone-11",
        NATIVIUM_JOB_DEVICES: devices,
      },
    },
  );
  expect(ran.stdout).toBe(
    "device: sn-iphone-11's apps are built for iphoneos only\nPHONE1 PHONE1 iphoneos\n",
  );
  expect(ran.status).toBe(3);
});

type Manifest = Record<string, Record<string, string> | undefined>;

function manifestOf(folder: string): Manifest {
  return JSON.parse(
    readFileSync(path.join(root, folder, "package.json"), "utf8"),
  ) as Manifest;
}

function workspaceFolders(): Map<string, string> {
  const folders = new Map<string, string>();
  const groups = ["packages", "hosts", "apps", "frameworks", "tools"];
  for (const group of groups) {
    const names = readdirSync(path.join(root, group));
    for (const name of names) {
      const folder = `${group}/${name}`;
      if (existsSync(path.join(root, folder, "package.json")))
        folders.set(String(manifestOf(folder).name), folder);
    }
  }
  return folders;
}

function workspaceDependencies(
  folder: string,
  folders: Map<string, string>,
): Array<string> {
  const manifest = manifestOf(folder);
  const fields = ["dependencies", "devDependencies", "peerDependencies"];
  const entries = fields.flatMap((field) =>
    Object.entries(manifest[field] ?? {}),
  );
  return entries
    .filter(([, version]) => version.startsWith("workspace:"))
    .map(([name]) => folders.get(name))
    .filter((found) => found != null);
}

function closure(start: string, folders: Map<string, string>): Set<string> {
  const seen = new Set<string>();
  let pending = [start];
  while (pending.length > 0) {
    const fresh = pending.filter((folder) => !seen.has(folder));
    for (const folder of fresh) seen.add(folder);
    pending = fresh.flatMap((folder) => workspaceDependencies(folder, folders));
  }
  return seen;
}

it("declares every workspace package that the CLI and each suite's app depend on among that suite's reads", () => {
  const folders = workspaceFolders();
  for (const [name, suite] of Object.entries(SUITES)) {
    const apps = suite.reads.areas.filter(
      (area) => area.startsWith("apps/") || area.startsWith("frameworks/"),
    );
    const needed = [
      ...closure("packages/cli", folders),
      ...apps.flatMap((app) => [...closure(app, folders)]),
    ];
    const missing = needed.filter(
      (folder) => !isCovered(`${folder}/src/x.ts`, readsOf(name)),
    );
    expect(missing, name).toEqual([]);
  }
});

function scriptsNamedIn(source: string): Array<string> {
  return [...source.matchAll(/scripts\/[\w/.-]+\.ts/g)].map(([found]) => found);
}

function localImports(file: string): Array<string> {
  const source = readFileSync(path.join(root, file), "utf8");
  return [...source.matchAll(/from "(\.{1,2}\/[\w/.-]+\.ts)"/g)].map(
    ([, imported = ""]) =>
      path.relative(root, path.resolve(root, path.dirname(file), imported)),
  );
}

it("declares the device runner, every script that the host builds run, and each script those import, among every suite's reads", () => {
  const sources = execFileSync(
    "git",
    ["ls-files", "hosts/**/*.kts", "hosts/**/*.sh", "packages/cli/src/*.ts"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file !== "");
  let pending = [
    "scripts/device-run.ts",
    ...scriptsNamedIn(
      readFileSync(path.join(root, "scripts", "device-run.ts"), "utf8"),
    ).filter((file) => !file.startsWith("scripts/scheduler/")),
    ...new Set(
      sources.flatMap((file) =>
        scriptsNamedIn(readFileSync(path.join(root, file), "utf8")),
      ),
    ),
  ];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const fresh = pending.filter(
      (file) => !seen.has(file) && existsSync(path.join(root, file)),
    );
    for (const file of fresh) seen.add(file);
    pending = fresh.flatMap((file) => localImports(file));
  }
  for (const name of Object.keys(SUITES)) {
    const missing = [...seen].filter((file) => !isCovered(file, readsOf(name)));
    expect(missing, name).toEqual([]);
  }
});

const PASSED = {
  suite: "selection",
  device: "sn-android",
  platform: "android" as const,
  result: "pass" as const,
  control: false,
  args: [],
  seconds: 40,
  toolchain: {},
  env: {},
  tree: "t",
};

it("runs a series of repeats in as few leases as fit half the run limit, all on one checkout per head, so one cold build serves every repeat", () => {
  const step = { suite: "selection", args: [] };
  const timed = seriesJobs([["sn-android", [step]]], 5, () => 200);
  expect(timed.map(([, steps]) => steps.length)).toEqual([3, 2]);
  expect(timed.map((job) => job[2])).toEqual([0, 0]);
  const untimed = seriesJobs([["sn-ios", [step]]], 3, () => null);
  expect(untimed.map(([, steps]) => steps.length)).toEqual([1, 1, 1]);
  const checkout = seriesCheckout("0123456789abcdef");
  expect(checkout).toMatch(/-series-0123456789ab$/);
  const command = jobCommand("sn-ios", [step, step], false, {
    checkout,
    commit: "c0ffee",
    plant: "",
  });
  expect(command.slice(5, 9)).toEqual([
    "--checkout",
    checkout,
    "--commit",
    "c0ffee",
  ]);
  expect(command).not.toContain("--here");
});

it("forwards every variable a suite declares to the device job, and fails a job where one didn't arrive", () => {
  const steps = [{ suite: "webrtc", args: ["wpt-3"] }];
  const env = { SN_WPT_ONLY: "no-media-call", SN_CHROMIUM_APK: "/x.apk" };
  expect(forwardedEnv(steps, env)).toEqual({ SN_WPT_ONLY: "no-media-call" });
  const command = jobCommand("sn-ios", steps, false, { env });
  const sent: Record<string, string> = {};
  const flags = command.entries();
  for (const [index, flag] of flags)
    if (flag === "--env") {
      const [name = "", ...value] = (command[index + 1] ?? "").split("=");
      sent[name] = value.join("=");
    }
  expect(sent.SN_WPT_ONLY).toBe("no-media-call");
  expect(unreachedEnv(sent)).toEqual([]);
  expect(unreachedEnv({ SN_DEVICE_ENV: sent.SN_DEVICE_ENV })).toEqual([
    "SN_WPT_ONLY",
  ]);
  expect(unreachedEnv({ ...sent, SN_WPT_ONLY: "other" })).toEqual([
    "SN_WPT_ONLY",
  ]);
  expect(unreachedEnv({})).toEqual([]);
  const text = JSON.stringify([{ suite: "text", args: [] }]);
  expect(
    missingPaths({
      SN_DEVICE_PLAN: text,
      SN_CHROMIUM_APK: "/nowhere/ChromePublic.apk",
    }),
  ).toEqual([
    "SN_CHROMIUM_APK is /nowhere/ChromePublic.apk, which doesn't exist on this worker",
  ]);
  expect(missingPaths({ SN_DEVICE_PLAN: text, SN_CHROMIUM_APK: root })).toEqual(
    [],
  );
  expect(missingPaths({ SN_DEVICE_PLAN: text })).toEqual([]);
});

it("pins a run to one snapshot commit of the worktree, uncommitted changes included, without moving HEAD or the index", () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), "device-snapshot-"));
  const git = (...args: Array<string>) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, encoding: "utf8" },
    ).trim();
  git("init", "-q");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "a.txt");
  git("commit", "-qm", "one");
  const head = git("rev-parse", "HEAD");
  writeFileSync(path.join(repo, "a.txt"), "two\n");
  writeFileSync(path.join(repo, "b.txt"), "new\n");
  const commit = snapshotCommit(repo);
  expect(git("show", `${commit}:a.txt`)).toBe("two");
  expect(git("show", `${commit}:b.txt`)).toBe("new");
  expect(git("rev-parse", `${commit}^`)).toBe(head);
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(git("status", "--porcelain")).toBe("M a.txt\n?? b.txt");
  writeFileSync(path.join(repo, "a.txt"), "three\n");
  expect(git("show", `${commit}:a.txt`)).toBe("two");
  rmSync(repo, { recursive: true, force: true });
});

it("runs the jobs that share a checkout on one host one after another, so none outwaits the queue behind its siblings", () => {
  const step = { suite: "apps", args: [] };
  const jobs: Array<[string, Array<typeof step>, number]> = [
    ["sn-ios", [step], 0],
    ["sn-android", [step], 0],
    ["sn-pixel-6a", [step], 0],
    ["sn-ios", [step], 1],
    ["sn-android", [step], 0],
  ];
  expect(chainsOf(jobs)).toEqual([[0, 2], [1, 4], [3]]);
  expect(chainsOf(jobs, "devx-series-0123")).toEqual([
    [0, 2, 3],
    [1, 4],
  ]);
});

it("catches a planted failure in one repeat of a series as nondeterministic, and leaves an unplanted series whole", () => {
  const runs = [0, 1, 2].map((index) =>
    plantedRepeat(PASSED, index, "flaky-repeat"),
  );
  expect(runs.map((run) => run.result)).toEqual(["pass", "fail", "pass"]);
  expect(seriesSummary(runs)).toEqual([
    {
      line: "series selection on android: 2 of 3 passed, nondeterministic (planted: the second run in the lease failed)",
      isMixed: true,
      isStale: false,
      isSplit: false,
    },
  ]);
  const clean = [0, 1, 2].map((index) =>
    plantedRepeat(PASSED, index, undefined),
  );
  expect(seriesSummary(clean)).toEqual([
    {
      line: "series selection on android: 3 of 3 passed",
      isMixed: false,
      isStale: false,
      isSplit: false,
    },
  ]);
});

it("fails a series whose runs tested more than one tree", () => {
  const runs = ["aaaaaaaaaaaa1", "aaaaaaaaaaaa1", "bbbbbbbbbbbb2"].map(
    (tree) => ({ ...PASSED, tree }),
  );
  const [split] = seriesSummary(runs);
  expect(split?.isSplit).toBe(true);
  expect(split?.line).toContain(
    "ran on 2 trees (aaaaaaaaaaaa, bbbbbbbbbbbb), so its runs aren't repeats of one tree",
  );
  expect(seriesSummary(runs.slice(0, 2))[0]?.isSplit).toBe(false);
});

it("fails a series whose unstable entry never showed in more runs than its rate makes likely, and keeps one it can't yet call", () => {
  const absent = [0, 1, 2].map(() => ({
    ...PASSED,
    unstable: { "webrtc/a.html": false },
  }));
  const [stale] = seriesSummary(absent, () => 3 / 4);
  expect(stale?.isStale).toBe(true);
  expect(stale?.line).toContain(
    "stale unstable entry webrtc/a.html: absent in all 3 runs, a 0.016 chance at its rate; delete it",
  );
  expect(seriesSummary(absent, () => 1 / 3)[0]?.isStale).toBe(false);
  const shown = absent.map((run, index) =>
    index === 1 ? { ...run, unstable: { "webrtc/a.html": true } } : run,
  );
  const [kept] = seriesSummary(shown, () => 3 / 4);
  expect(kept?.isStale).toBe(false);
  expect(kept?.line).toContain("unstable webrtc/a.html seen in 1 of 3");
});

it("sizes a phone's shards by its own time per unit, and runs one unit per job on a phone with no timing yet", () => {
  const units = Object.keys(SUITES.apps?.units ?? {});
  const asked: Array<string | undefined> = [];
  const timed = plan(
    ["apps"],
    ["sn-pixel-6a"],
    [],
    false,
    (suite, platform, phone) => {
      asked.push(phone);
      return suite === "apps" && platform === "android" && phone != null
        ? 200
        : 20;
    },
  );
  expect(asked).toEqual(["sn-pixel-6a"]);
  expect(timed[0]?.[1]).toHaveLength(Math.ceil((units.length * 200) / 600));
  const fresh = plan(["apps"], ["sn-pixel-6a"], [], false, unmeasured);
  expect(fresh[0]?.[1].map((step) => step.args.length)).toEqual(
    units.map(() => 1),
  );
  const emulator = plan(["apps"], ["sn-android"], [], false, unmeasured);
  expect(emulator[0]?.[1]).toHaveLength(1);
});

it("places a suite that names a phone on that phone beside the emulators, and keeps every other suite off it", () => {
  const devices = ["sn-android", "sn-pixel-6a"];
  const apps = plan(["apps"], devices, [], false, measured);
  expect(apps.map(([, steps]) => steps.length > 0)).toEqual([true, true]);
  const paint = plan(["paint"], devices, [], false, measured);
  expect(paint.map(([, steps]) => steps.length)).toEqual([1, 0]);
  expect(SUITES.apps?.phones).toEqual({ android: "sn-pixel-6a" });
  expect(SUITES.wasm?.phones).toEqual({ android: "sn-pixel-6a" });
});

async function stoppedRun(
  plant: string,
): Promise<{ result: string; reason?: string }> {
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-stop-"));
  const script = path.join(folder, "suite.mjs");
  writeFileSync(
    script,
    'process.on("SIGTERM", () => { console.error("browser.newPage: Target page, context or browser has been closed"); process.exit(1); }); console.log("ready"); setInterval(() => {}, 1000);\n',
  );
  const runner = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { runSuite } = await import(${JSON.stringify(path.join(root, "scripts/device-run.ts"))}); const outcome = await runSuite("selection", [], false, ${JSON.stringify(script)}); console.log("outcome " + JSON.stringify({ result: outcome.result, reason: outcome.reason }));`,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        SN_PLATFORM: "ios",
        NATIVIUM_SCHEDULER_PLANT: plant,
      },
    },
  );
  let output = "";
  runner.stdout.on("data", (chunk: Uint8Array) => {
    output += String(chunk);
  });
  while (!output.includes("ready")) await delay(100);
  runner.kill("SIGTERM");
  await new Promise((resolve) => runner.on("close", resolve));
  const line = /^outcome (.*)$/m.exec(output)?.[1] ?? "{}";
  return JSON.parse(line) as { result: string; reason?: string };
}

it("records a run stopped by a signal as infrastructure even when its suite then exits 1, and the control that forgets the stop records a failure", async () => {
  expect(await stoppedRun("")).toEqual({
    result: "infra",
    reason: "device-run was stopped by SIGTERM",
  });
  const unrecorded = await stoppedRun("unrecorded-stop");
  expect(unrecorded.result).toBe("fail");
}, 60_000);

it("fails a suite with no verdict at all", () => {
  expect(suiteExit([])).toBe(1);
});

it("fails a green run that is missing a unit it was given, named or not", () => {
  const units = unitsOf("webrtc", [], false, "ios");
  expect(units).toContain("reload");
  const output = "wpt 9/9\nran units: wpt-1 wpt-2 wpt-3 calls\n";
  expect(classify(0, output, false, units)).toEqual({
    result: "fail",
    reason: "never ran reload",
  });
  expect(
    classify(0, "ran units: reload wpt-1 wpt-2 wpt-3 calls", false, units),
  ).toEqual({ result: "pass" });
  expect(classify(0, "wpt 9/9", false, units).result).toBe("fail");
});

it("lists a unit as run only once every part of it has a verdict, so one that started and died isn't listed", () => {
  const due = ["reload", "calls", "wpt-1", "wpt-1", "wpt-2"];
  expect(ranUnits(due, due)).toBe("ran units: reload calls wpt-1 wpt-2");
  const died = ranUnits(due, ["reload", "wpt-1", "wpt-2"]);
  expect(died).toBe("ran units: reload wpt-2");
  expect(classify(0, died, false, ["reload", "calls"])).toEqual({
    result: "fail",
    reason: "never ran calls",
  });
});

it("refuses a unit no suite has, and one the device's platform doesn't have", () => {
  expect(unknownUnits(["webrtc"], ["sn-ios"], ["calls"])).toEqual([]);
  expect(unknownUnits(["webrtc"], ["sn-ios"], ["cals"])).toEqual([
    "webrtc has no unit cals on ios",
  ]);
  expect(
    unknownUnits(["a11y"], ["sn-ios", "sn-android"], ["disclosure"]),
  ).toEqual(["a11y has no unit disclosure on ios"]);
});

it("exits 1 and names an unknown unit before it takes a device", () => {
  const run = spawnSync(
    process.execPath,
    ["scripts/device-run.ts", "webrtc", "--on", "sn-ios", "--", "cals"],
    { cwd: root, encoding: "utf8" },
  );
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("webrtc has no unit cals on ios");
});

function row(records: Parameters<typeof needs>[1]) {
  const found = needs(listing, records, {}).find(
    (each) => each.suite === "a11y" && each.platform === "ios" && !each.control,
  );
  if (found == null) throw new Error("no a11y row on ios");
  return found;
}

it("calls a unit its platform lacks not on this platform, neither passed nor missing", () => {
  expect(unitNames("a11y", "ios")).not.toContain("disclosure");
  expect(unitNames("a11y", "android")).toContain("disclosure");
  const met = row(unitNames("a11y", "ios").map((unit) => passing(unit)));
  expect(met.met).toBe(true);
  expect(needLines(met, []).join("\n")).toMatch(
    /^ok a11y on ios\nnot on this platform: a11y on ios, .*\bdisclosure\b/,
  );
  const missing = row([passing("other")]);
  expect(missing.missing).not.toContain("disclosure");
});

it("says how many steps of a passing flow never ran, on the suite's line and in needs", () => {
  const units = unitNames("a11y", "ios");
  const [first = ""] = units;
  const passes = units.map((unit) => passing(unit));
  expect(needLines(row(passes), [])[0]).toBe("ok a11y on ios");
  const short = { ...passing(first), notRun: { [first]: 25 } };
  expect(needLines(row([...passes, short]), [])[0]).toBe(
    `ok a11y on ios, steps not run: 25 in ${first}`,
  );
  expect(needLines(row([...passes, short, passing(first)]), [])[0]).toBe(
    "ok a11y on ios",
  );
  expect(notRunNote({ lab: 25, feed: 2 })).toBe(
    ", steps not run: 25 in lab, 2 in feed",
  );
  expect(notRunNote()).toBe("");
});

function asked(device: string, suites: Array<string>): string {
  const command = jobCommand(
    device,
    suites.map((suite) => ({ suite, args: [] })),
    false,
  );
  return command[command.indexOf("--mem") + 1] ?? "";
}

it("asks for the most memory any of a device job's suites declares", () => {
  expect(asked("sn-android", ["windows"])).toBe("7300");
  expect(asked("sn-android-2", ["windows", "apps"])).toBe("11700");
  expect(asked("sn-android", ["apps", "wasm"])).toBe("12100");
  expect(asked("sn-ios", ["apps"])).toBe("4500");
});

it("asks for no emulator's memory when a job runs on the Pixel", () => {
  expect(asked("sn-pixel-6a", ["apps"])).toBe("5500");
  expect(asked("sn-pixel-6a", ["apps", "wasm"])).toBe("5500");
  const command = leasedCommand("sn-pixel-6a", ["true"]);
  expect(command[command.indexOf("--mem") + 1]).toBe("5500");
});

it("doesn't count a key as verified when it has both a failure and a pass, in either order, and ignores infrastructure", () => {
  const units = unitNames("a11y", "ios");
  const [first = ""] = units;
  const passes = units.map((unit) => passing(unit));
  const failed = { ...passing(first), result: "fail" as const };
  const infra = { ...passing(first), result: "infra" as const };
  expect(row([...passes, infra]).met).toBe(true);
  for (const records of [
    [failed, ...passes],
    [...passes, failed],
    [failed, ...passes, passing(first), passing(first)],
  ])
    expect(row(records).met).toBe(false);
  expect(needLines(row([...passes, failed]), [])[0]).toBe(
    `mixed: 1 failed, 1 passed: a11y on ios, ${first}`,
  );
});

function everyKey(files: Listing, read: Parameters<typeof keyOf>[2]) {
  const keys = new Map<string, string>();
  for (const [suite, { platforms, env }] of Object.entries(SUITES))
    for (const platform of platforms)
      for (const isControl of [false, true])
        for (const unit of unitsOf(suite, [], isControl, platform))
          keys.set(
            [suite, platform, isControl ? "control" : "run", unit].join(" "),
            keyOf(
              {
                suite,
                unit,
                platform,
                control: isControl,
                toolchain: {},
                env: Object.fromEntries(env.map((name) => [name, ""])),
              },
              files,
              read,
            ),
          );
  return keys;
}

function changedKeys(edit: (all: ReturnType<typeof allExpectations>) => void) {
  const edited = allExpectations();
  edit(edited);
  const read = (blob: string) => (blob === "e2" ? edited : allExpectations());
  const before = everyKey([...listing, [EXPECTATIONS, "e1"]], read);
  const after = everyKey([...listing, [EXPECTATIONS, "e2"]], read);
  return [...before.keys()].filter((id) => before.get(id) !== after.get(id));
}

function prefixes(ids: Array<string>): Array<string> {
  return [
    ...new Set(ids.map((id) => id.split(" ").slice(0, 2).join(" "))),
  ].toSorted((a, b) => a.localeCompare(b));
}

it("changes only a suite's own keys on that platform when an entry for it changes", () => {
  expect(changedKeys(() => {})).toEqual([]);
  const changed = changedKeys((all) => {
    all.suites.text = {
      ...all.suites.text,
      ios: {
        ...all.suites.text?.ios,
        planted: { item: "i", bug: "b", differences: ["x"] },
      },
    };
  });
  expect(changed).toEqual(["text ios run *", "text ios control *"]);
});

it("changes the keys of every suite and platform whose entries use a symptom when its pattern changes, and no others", () => {
  const all = allExpectations();
  for (const symptom of Object.keys(all.symptoms)) {
    const using = Object.entries(all.suites).flatMap(([suite, platforms]) =>
      Object.entries(platforms)
        .filter(([, entries]) =>
          Object.values(entries).some((entry) =>
            [
              ...(entry.failing?.symptoms ?? []),
              ...(entry.unstable?.symptoms ?? []),
            ].includes(symptom),
          ),
        )
        .map(([platform]) => `${suite} ${platform}`),
    );
    const changed = changedKeys((edited) => {
      edited.symptoms[symptom] = "planted";
    });
    expect(prefixes(changed), symptom).toEqual(
      using.toSorted((a, b) => a.localeCompare(b)),
    );
  }
});

it("asks for every control again when the judge or the plant matching changes", () => {
  for (const file of ["scripts/expectations.ts", "scripts/device-plants.ts"])
    for (const suite of Object.keys(SUITES))
      expect(isCovered(file, ownFilesOf(suite)), `${suite} ${file}`).toBe(true);
});
