import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import {
  cluster,
  didHappen,
  fakeDevices,
  guarded,
  marker,
  placed,
  within,
} from "./scheduler-fixture.ts";

async function restartedServices(
  plant: string,
): Promise<{ exits: Array<number>; named: Array<boolean> }> {
  const scheduler = await cluster(plant);
  const services = path.join(scheduler.root, "services");
  mkdirSync(services);
  writeFileSync(path.join(services, "adb"), "100");
  await scheduler.worker("w1", {
    devices: "sn-android=android:1",
    env: { NATIVIUM_SCHEDULER_TEST_SERVICES: services },
  });
  const restart = (device: string, id: string): Run =>
    scheduler.run([
      ...(device === "" ? [] : ["--device", device]),
      "--",
      "sh",
      "-c",
      `echo ${id} > ${path.join(services, "adb")}`,
    ]);
  const runs: Array<Run> = [];
  for (const [device, id] of [
    ["sn-android", "101"],
    ["adb", "102"],
    ["", "103"],
    ["sn-android", "error"],
  ] as const) {
    const run = restart(device, id);
    await within(run.done, 20_000);
    runs.push(run);
  }
  scheduler.stop();
  return {
    exits: await Promise.all(runs.map(async (run) => run.done)),
    named: runs.map((run) =>
      run
        .output()
        .includes(
          "the adb service on w1-host restarted or stopped during this job, which didn't hold the adb exclusive",
        ),
    ),
  };
}

async function cleanedDevices(
  plant: string,
): Promise<{ left: Array<string>; output: string }> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  await scheduler.worker("w1", {
    devices: "sn-ios=ios:2,sn-android=android:1",
    env,
  });
  const emulator = path.join(state, "adb", "emulator-5554");
  mkdirSync(emulator);
  writeFileSync(path.join(emulator, "com.android.chrome"), "");
  const run = scheduler.run([
    "--device",
    "sn-ios",
    "--device",
    "sn-android",
    "--",
    "sh",
    "-c",
    `echo Booted > ${state}/sims/CLONE-1; touch ${emulator}/dev.nativium.left ${emulator}/org.test.app; printf 'ios CLONE-1\nandroid emulator-5554\napp android emulator-5554 org.test.app\n' >> "$NATIVIUM_JOB_DEVICES"; echo "leased $NATIVIUM_SCHEDULER_DEVICES"`,
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  const left = [
    "sims/CLONE-1",
    "adb/emulator-5554/dev.nativium.left",
    "adb/emulator-5554/org.test.app",
    "adb/emulator-5554/com.android.chrome",
  ].filter((file) => existsSync(path.join(state, file)));
  return { left, output: run.output() };
}

function leasing(wait: number): Array<string> {
  return ["--device", "sn-ios", "--wait", String(wait), "--", "true"];
}

async function resolvedAdb(plant: string): Promise<number | null> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  mkdirSync(path.join(state, "adb", "emulator-5554"), { recursive: true });
  await scheduler.worker("w1", {
    devices: "sn-android=android:1",
    env: {
      ANDROID_HOME: env.ANDROID_HOME,
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    },
  });
  const first = scheduler.run([
    "--device",
    "sn-android",
    "--",
    "sh",
    "-c",
    `touch ${state}/adb/emulator-5554/dev.nativium.left; echo "android emulator-5554" >> "$NATIVIUM_JOB_DEVICES"`,
  ]);
  await within(first.done, 10_000);
  const second = scheduler.run([
    "--device",
    "sn-android",
    "--wait",
    "60",
    "--",
    "true",
  ]);
  const exit = await within(second.done, 10_000);
  scheduler.stop();
  return exit;
}

async function heldBack(
  plant: string,
): Promise<{ second: number | null; third: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  await scheduler.worker("w1", { devices: "sn-ios=ios:1", env });
  writeFileSync(path.join(state, "stuck"), "");
  const first = scheduler.run([
    "--device",
    "sn-ios",
    "--",
    "sh",
    "-c",
    `echo Booted > ${state}/sims/CLONE-2; echo "ios CLONE-2" >> "$NATIVIUM_JOB_DEVICES"`,
  ]);
  await within(first.done, 10_000);
  const second = scheduler.run(leasing(40));
  const secondExit = await within(second.done, 6000);
  rmSync(path.join(state, "stuck"));
  const third = scheduler.run(leasing(200));
  const thirdExit = await within(third.done, 15_000);
  scheduler.stop();
  return {
    second: secondExit,
    third: thirdExit,
    output: first.output() + second.output(),
  };
}

async function leased(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", {
    slots: 6,
    devices: "sn-a=android:1,sn-b=android:1",
  });
  const file = path.join(scheduler.root, "order");
  const job = (device: string, label: string, seconds = 0): Run =>
    scheduler.run([
      "--device",
      device,
      "--",
      "sh",
      "-c",
      `echo ${label} >> ${file}; sleep ${seconds}`,
    ]);
  const first = job("sn-a", "a1", 3);
  await didHappen(() => existsSync(file), 10_000);
  const second = job("sn-a", "a2");
  const other = job("sn-b", "b", 3);
  await placed(scheduler, [first, second, other]);
  const exclusive = job("adb", "adb");
  const running = await placed(scheduler, [first, second, other, exclusive]);
  const lines = (): Array<string> =>
    readFileSync(file, "utf8").split("\n").filter(Boolean);
  await didHappen(() => lines().length >= running, 10_000);
  const early = lines();
  await Promise.all(
    [first, second, other, exclusive].map(async (run) => run.done),
  );
  scheduler.stop();
  const named = [
    /device sn-a is leased by job \d+/.test(second.output()),
    /adb needs every android device on the host to itself, and job \d+/.test(
      exclusive.output(),
    ),
  ];
  return `${early.toSorted((a, b) => a.localeCompare(b)).join(" ")} | ${named.join(" ")}`;
}

async function devicePeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { env: fakeDevices(scheduler.root).env });
  const udid = `TEST-DEVICE-${path.basename(scheduler.root)}`;
  const device = guarded(
    [
      "-e",
      "const held = Buffer.alloc(200e6, 1); setInterval(() => held.length, 1000)",
      udid,
    ],
    {
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        NATIVIUM_SCHEDULER_TEST_RUN: marker(scheduler.root),
      },
    },
  );
  await delay(500);
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo "ios ${udid}" >> "$NATIVIUM_JOB_DEVICES"; sleep 2`,
  ]);
  await within(run.done, 10_000);
  device.kill("SIGKILL");
  scheduler.stop();
  return Number(/peak memory (\d+) MB/.exec(run.output())?.[1] ?? -1);
}

async function leftBehind(
  plant: string,
  platform: "android" | "ios",
): Promise<{
  left: Array<string>;
  exits: Array<number | null>;
  output: string;
}> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  const devices = ["sn-a", "sn-b", "sn-c", "sn-d"];
  const overlays = path.join(scheduler.root, "emulator-tmp");
  mkdirSync(path.join(overlays, "sn-d"), { recursive: true });
  writeFileSync(path.join(overlays, "sn-d", "emulator-orphan.qcow2"), "");
  await scheduler.worker("w1", {
    devices: devices.map((device) => `${device}=${platform}:1`).join(","),
    unit: "emu@",
    emulatorTmp: overlays,
    env,
  });
  const bin = path.join(scheduler.root, "bin");
  const sims = path.join(state, "sims");
  const names = path.join(state, "names");
  mkdirSync(names, { recursive: true });
  const seeded: Array<[string, string]> = [
    ...devices.map((device): [string, string] => [`GOLD-${device}`, device]),
    ["OTHER", "sn-run-1-job-999999"],
  ];
  for (const [udid, name] of seeded) {
    writeFileSync(path.join(sims, udid), "Shutdown");
    writeFileSync(path.join(names, udid), name);
  }
  const simctl = path.join(process.cwd(), "scripts", "simctl.ts");
  const start = (device: string): string =>
    platform === "android"
      ? `${bin}/systemctl --user start emu@${device} && mkdir -p ${overlays}/${device} && touch ${overlays}/${device}/emulator-x.qcow2`
      : `xcrun simctl boot GOLD-${device} && xcrun simctl boot $(node -e 'import(${JSON.stringify(simctl)}).then((m) => console.log(m.cloneSimulator("GOLD-${device}", "sn-run-1")))')`;
  const starting = (device: string, rest: Array<string>, tail: string): Run =>
    scheduler.run([
      "--device",
      device,
      ...rest,
      "--",
      "sh",
      "-c",
      `${start(device)}${tail}`,
    ]);
  const exited = starting("sn-a", [], "");
  const stopped = starting("sn-b", ["--limit", "20"], "; sleep 30");
  await Promise.all([
    within(exited.done, 20_000),
    within(stopped.done, 20_000),
  ]);
  const stuckFile = path.join(
    state,
    platform === "android" ? "stuck-unit" : "stuck",
  );
  writeFileSync(stuckFile, "");
  const stuck = starting("sn-c", [], "");
  await within(stuck.done, 20_000);
  const held = scheduler.run([
    "--device",
    "sn-c",
    "--wait",
    "40",
    "--",
    "true",
  ]);
  const heldExit = await within(held.done, 6000);
  rmSync(stuckFile);
  const released = scheduler.run([
    "--device",
    "sn-c",
    "--wait",
    "200",
    "--",
    "true",
  ]);
  const releasedExit = await within(released.done, 15_000);
  const units = path.join(state, "units");
  const left =
    platform === "android"
      ? [
          ...(existsSync(units) ? readdirSync(units) : []),
          ...readdirSync(overlays).flatMap((device) =>
            readdirSync(path.join(overlays, device)).map(
              (file) => `${device}/${file}`,
            ),
          ),
        ]
      : readdirSync(sims)
          .map((udid) => ({
            udid,
            state: readFileSync(path.join(sims, udid), "utf8").trim(),
          }))
          .filter(
            ({ udid, state: now }) =>
              now !== "Shutdown" || !udid.startsWith("GOLD-"),
          )
          .map(
            ({ udid, state: now }) =>
              `${readFileSync(path.join(names, udid), "utf8")
                .trim()
                .replace(/-job-(?!999999)\d+$/, "-job-N")} ${now}`,
          );
  scheduler.stop();
  return {
    left: left.toSorted((a, b) => a.localeCompare(b)),
    exits: [heldExit, releasedExit],
    output: [exited, stopped, stuck, held].map((run) => run.output()).join(""),
  };
}

describe("the scheduler", () => {
  it("counts a device registered with a job's lease, outside its process tree, in the job's peak memory, and the control that skips devices misses it", async ({
    expect,
  }) => {
    expect(await devicePeak("")).toBeGreaterThan(150);
    const planted = await devicePeak("device-memory");
    expect(planted).toBeGreaterThanOrEqual(0);
    expect(planted).toBeLessThan(100);
  });

  it("verifies each registered device's cleanup by kind when its lease ends and cleans up what the job left, and the control without the check leaves the clone, the test apps, and the app", async ({
    expect,
  }) => {
    const kept = await cleanedDevices("");
    expect(kept.left, kept.output).toEqual([
      "adb/emulator-5554/com.android.chrome",
    ]);
    expect(kept.output).toContain("leased sn-ios sn-android");
    expect(kept.output).toMatch(
      /recovered: on w1-host, simulator CLONE-1 is still there \(Booted\)/,
    );
    expect(kept.output).toMatch(/, [1-9]\d* recover(?:y|ies)\n/);
    const planted = await cleanedDevices("device-check");
    expect(planted.left, planted.output).toHaveLength(4);
    const uncounted = await cleanedDevices("uncounted-recovery");
    expect(uncounted.output).toContain(", 0 recoveries\n");
  });

  it("runs an Android cleanup check with the adb under ANDROID_HOME when PATH has none, and the control that takes adb from PATH holds the device back", async ({
    expect,
  }) => {
    expect(
      await Promise.all([resolvedAdb(""), resolvedAdb("adb-on-path")]),
    ).toEqual([0, 75]);
  });

  it("holds a device back while its cleanup check fails and leases it again once the check passes, and the control without the check leases the dirty device", async ({
    expect,
  }) => {
    const kept = await heldBack("");
    expect(kept.second, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /infrastructure failure: on w1-host, simulator CLONE-2 is still there \(Booted\), and a clone must be deleted when its job ends; sn-ios stays held back until it passes/,
    );
    expect(kept.output).toContain(
      "device sn-ios is held back until its cleanup check passes",
    );
    expect(kept.third, kept.output).toBe(0);
    const planted = await heldBack("device-check");
    expect(planted.second, planted.output).toBe(0);
  });

  it("fails a job that restarts the adb server without holding the adb exclusive, naming it, passes the job that holds it, and passes a job that leased no android device and a job whose probe failed; the control that skips the check passes all four, the control that checks every job fails the third, and the control that reads a failed probe as stopped fails the fourth", async ({
    expect,
  }) => {
    const [kept, unheld, stopped, every] = await Promise.all([
      restartedServices(""),
      restartedServices("unheld-restart"),
      restartedServices("probe-as-stopped"),
      restartedServices("every-job"),
    ]);
    expect(kept.exits).toEqual([1, 0, 0, 0]);
    expect(kept.named).toEqual([true, false, false, false]);
    expect(unheld.exits).toEqual([0, 0, 0, 0]);
    expect(every.exits).toEqual([1, 0, 1, 0]);
    expect(stopped.exits).toEqual([1, 0, 0, 1]);
  });

  it.for(["android", "ios"] as const)(
    "releases what a job left on each %s device it leased, whether it exited or was stopped, including an emulator's overlays, deletes overlays no emulator owns, and holds the device back until that is released; the controls that skip the release, the overlay scan, or the overlay delete leave what they skip",
    async (platform, { expect }) => {
      const kept = await leftBehind("", platform);
      const other = platform === "ios" ? ["sn-run-1-job-999999 Shutdown"] : [];
      expect(kept.left, kept.output).toEqual(other);
      expect(kept.output).toMatch(
        platform === "android"
          ? /scheduler: stopped emu@sn-a, which the job that leased sn-a left behind[\s\S]*scheduler: stopped emu@sn-b, which the job that leased sn-b left behind/
          : /scheduler: shut down simulator sn-a, which the job that leased sn-a left behind[\s\S]*scheduler: deleted simulator sn-run-1-job-\d+ \(C[^)]*\), which the job that leased sn-b left behind/,
      );
      expect(kept.output).toMatch(
        /infrastructure failure: on w1-host, [^\n]*, after the job that leased sn-c ended; sn-c stays held back until it passes/,
      );
      const reasons =
        platform === "android"
          ? ["emu@sn-c still runs after systemctl --user stop"]
          : [
              "simulator sn-c is still Booted after simctl shutdown",
              "is still there after simctl delete",
            ];
      for (const reason of reasons) expect(kept.output).toContain(reason);
      expect(kept.exits, kept.output).toEqual([75, 0]);
      const planted = await leftBehind("no-release", platform);
      expect(planted.left, planted.output).toEqual(
        platform === "android"
          ? [
              "emu@sn-a",
              "emu@sn-b",
              "emu@sn-c",
              "sn-a/emulator-x.qcow2",
              "sn-b/emulator-x.qcow2",
              "sn-c/emulator-x.qcow2",
            ]
          : [
              "sn-a Booted",
              "sn-b Booted",
              "sn-c Booted",
              "sn-run-1-job-999999 Shutdown",
              "sn-run-1-job-N Booted",
              "sn-run-1-job-N Booted",
              "sn-run-1-job-N Booted",
            ],
      );
      expect(planted.exits, planted.output).toEqual([0, 0]);
      if (platform === "ios") return;
      expect(kept.output).toContain(
        "scheduler: deleted 1 emulator overlays of sn-a, which the job that leased sn-a left behind",
      );
      const [unscanned, undeleted] = await Promise.all([
        leftBehind("no-overlay-scan", platform),
        leftBehind("no-overlay-delete", platform),
      ]);
      expect(unscanned.left).toEqual(["sn-d/emulator-orphan.qcow2"]);
      expect(undeleted.left).toEqual([
        "sn-a/emulator-x.qcow2",
        "sn-b/emulator-x.qcow2",
        "sn-c/emulator-x.qcow2",
        "sn-d/emulator-orphan.qcow2",
      ]);
    },
  );
  it("leases each device to as many jobs as the worker offers, an exclusive resource to one job with no other device of its platform, and names the holder, and the control without leases runs them all at once", async ({
    expect,
  }) => {
    expect(await leased("")).toBe("a1 b | true true");
    expect(await leased("device-lease")).toBe("a1 a2 adb b | false false");
  });
});
