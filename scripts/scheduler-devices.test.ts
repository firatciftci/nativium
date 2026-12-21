import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import { peakOf, placed } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  fakeDevices,
  guarded,
  marker,
  reached,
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
      `echo ${id} > ${path.join(services, "adb")}; echo restarted`,
    ]);
  const runs: Array<Run> = [];
  for (const [device, id] of [
    ["sn-android", "101"],
    ["adb", "102"],
    ["", "103"],
    ["sn-android", "error"],
  ] as const) {
    const run = restart(device, id);
    await within(run, 20_000);
    if (!/^restarted$/m.test(run.output()))
      throw new Error(`the job never restarted adb: ${run.output()}`);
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
  await within(run, 10_000);
  scheduler.stop();
  const left = [
    "sims/CLONE-1",
    "adb/emulator-5554/dev.nativium.left",
    "adb/emulator-5554/org.test.app",
    "adb/emulator-5554/com.android.chrome",
  ].filter((file) => existsSync(path.join(state, file)));
  return { left, output: run.output() };
}

async function defaultWaits(plant: string): Promise<Record<string, number>> {
  const scheduler = await cluster(plant);
  const runs = [
    scheduler.run(["--class", "device", "--device", "sn-ios", "--", "true"]),
    scheduler.run(["--class", "background", "--", "true"]),
    scheduler.run(["--class", "device", "--device", "sn-ios", "--", "true"], {
      NATIVIUM_WAIT: "900",
    }),
  ];
  const ledger = path.join(scheduler.root, "state", "ledger.db");
  const waits = (): Array<{ label: string; wait: number }> => {
    if (!existsSync(ledger)) return [];
    const db = new DatabaseSync(ledger, { readOnly: true });
    const rows = db
      .prepare(
        "SELECT id, json_extract(spec, '$.wait') AS wait FROM jobs ORDER BY id",
      )
      .all() as Array<{ id: number; wait: number }>;
    db.close();
    return rows.map(({ id, wait }) => ({ label: String(id), wait }));
  };
  await reached(
    () =>
      waits().length === 3 &&
      runs.every((run) => /scheduler: job \d+/.test(run.output())),
    20_000,
    () => scheduler.status(),
  );
  const found: Record<string, number> = {};
  for (const [index, run] of runs.entries()) {
    const id = /scheduler: job (\d+)/.exec(run.output())?.[1];
    found[["device", "background", "override"][index]!] =
      waits().find(({ label }) => label === id)?.wait ?? -1;
    run.child.kill("SIGKILL");
  }
  scheduler.stop();
  return found;
}

function leasing(wait: Array<string> = []): Array<string> {
  return ["--device", "sn-ios", ...wait, "--", "echo", "leased"];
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
    `touch ${state}/adb/emulator-5554/dev.nativium.left && echo "android emulator-5554" >> "$NATIVIUM_JOB_DEVICES" && echo seeded`,
  ]);
  await reached(
    () => first.output().includes("seeded\n"),
    10_000,
    first.output,
  );
  await within(first, 10_000);
  const second = scheduler.run([
    "--device",
    "sn-android",
    ...(plant === "" ? [] : ["--wait", "60"]),
    "--",
    "true",
  ]);
  const exit = await within(second, 10_000);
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
    `echo Booted > ${state}/sims/CLONE-2; echo "ios CLONE-2" >> "$NATIVIUM_JOB_DEVICES"; echo cloned`,
  ]);
  await within(first, 10_000);
  const second = scheduler.run(
    leasing(plant === "device-check" ? [] : ["--wait", "40"]),
  );
  const secondExit = await within(second, 6000);
  rmSync(path.join(state, "stuck"));
  const third = scheduler.run(leasing());
  const thirdExit = await within(third, 15_000);
  scheduler.stop();
  if (!/^cloned$/m.test(first.output()))
    throw new Error(`the job never left its clone: ${first.output()}`);
  for (const [run, exit] of [
    [second, secondExit],
    [third, thirdExit],
  ] as const)
    if (exit === 0 && !/^leased$/m.test(run.output()))
      throw new Error(`the job never leased the device: ${run.output()}`);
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
  await reached(
    () => existsSync(file),
    10_000,
    () => scheduler.status(),
  );
  const second = job("sn-a", "a2");
  const other = job("sn-b", "b", 3);
  await placed(scheduler, [first, second, other]);
  const exclusive = job("adb", "adb");
  const running = await placed(scheduler, [first, second, other, exclusive]);
  const lines = (): Array<string> =>
    readFileSync(file, "utf8").split("\n").filter(Boolean);
  await reached(
    () => lines().length >= running,
    10_000,
    () => scheduler.status(),
  );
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
  const held = path.join(scheduler.root, "held");
  const device = guarded(
    [
      "-e",
      `const held = Buffer.alloc(200e6, 1); require("node:fs").writeFileSync(${JSON.stringify(held)}, ""); setInterval(() => held.length, 1000)`,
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
  await reached(
    () => existsSync(held),
    10_000,
    () => `the device exited ${String(device.exitCode)}`,
  );
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    `echo "ios ${udid}" >> "$NATIVIUM_JOB_DEVICES"; sleep 2; echo leased`,
  ]);
  const exit = await within(run, 10_000);
  const hasHeld = device.exitCode == null && device.signalCode == null;
  device.kill("SIGKILL");
  scheduler.stop();
  if (!hasHeld) throw new Error("the device exited before its job ended");
  return peakOf({ exit, output: run.output() }, "leased");
}

async function deviceOffers(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  const alive = (udid: string, name: string): void => {
    mkdirSync(path.join(state, "names"), { recursive: true });
    writeFileSync(path.join(state, "sims", udid), "Shutdown");
    writeFileSync(path.join(state, "names", udid), name);
  };
  alive("ALIVE", "sn-alive");
  await scheduler.worker("w1", {
    devices: "sn-alive=ios:1,sn-dead=ios:1",
    checkDevices: true,
    env,
  });
  const line = (): string =>
    /^ {2}device sn-dead .*$/m.exec(scheduler.status())?.[0] ?? "";
  const states = [line()];
  alive("DEAD", "sn-dead");
  await reached(
    () => !line().includes("held back"),
    15_000,
    () => scheduler.status(),
  );
  states.push(
    line(),
    /^ {2}device sn-alive .*$/m.exec(scheduler.status())?.[0] ?? "",
  );
  scheduler.stop();
  return states;
}

describe("the scheduler", () => {
  it("gives a job submitted without --wait its class's wait cap, 3600 s for a device job and 14400 s for a background one, with NATIVIUM_WAIT only as an explicit override, so a device job no longer leaves a busy queue after 1800 s, and the control that keeps the 1800 s default gives the device job 1800", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      defaultWaits(""),
      defaultWaits("wait-default-1800"),
    ]);
    expect(kept).toEqual({ device: 3600, background: 14_400, override: 900 });
    expect(planted.device).toBe(1800);
  });

  it("offers a device only while it answers, holding back one whose simulator is gone with the reason named and offering it again once it's back, and the control keeps offering the dead one", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deviceOffers(""),
      deviceOffers("offer-dead-device"),
    ]);
    expect(kept[0]).toContain(
      "held back, it doesn't answer: xcrun simctl lists no available simulator named sn-dead on w1-host",
    );
    expect(kept[1]).toMatch(/^ {2}device sn-dead /);
    expect(kept[1]).not.toContain("held back");
    expect(kept[2]).toMatch(/^ {2}device sn-alive /);
    expect(kept[2]).not.toContain("held back");
    expect(planted[0]).toMatch(/^ {2}device sn-dead /);
    expect(planted[0]).not.toContain("held back");
  });

  it("counts a device registered with a job's lease, outside its process tree, in the job's peak memory, and the control that skips devices misses it", async ({
    expect,
  }) => {
    expect(await devicePeak("")).toBeGreaterThan(150);
    const planted = await devicePeak("device-memory");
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
    expect(uncounted.output).toMatch(
      /recovered: on w1-host, simulator CLONE-1 is still there \(Booted\)/,
    );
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

  it("fails a job that restarts the adb server without holding the adb exclusive, naming it, passes the job that holds it, and passes a job that leased no android device and a job whose probe failed; the control that skips the check passes all four, the control that checks every job fails the third, and the control that reads a failed probe as stopped fails the fourth, and the control that reads the service after the job started misses a restart the job made at once", async ({
    expect,
  }) => {
    const [kept, unheld, stopped, every, late] = await Promise.all([
      restartedServices(""),
      restartedServices("unheld-restart"),
      restartedServices("probe-as-stopped"),
      restartedServices("every-job"),
      restartedServices("late-services"),
    ]);
    expect(kept.exits).toEqual([1, 0, 0, 0]);
    expect(kept.named).toEqual([true, false, false, false]);
    expect(unheld.exits).toEqual([0, 0, 0, 0]);
    expect(every.exits).toEqual([1, 0, 1, 0]);
    expect(stopped.exits).toEqual([1, 0, 0, 1]);
    expect(late.exits).toEqual([0, 0, 0, 0]);
  });

  it("leases each device to as many jobs as the worker offers, an exclusive resource to one job with no other device of its platform, and names the holder, and the control without leases runs them all at once", async ({
    expect,
  }) => {
    expect(await leased("")).toBe("a1 b | true true");
    expect(await leased("device-lease")).toBe("a1 a2 adb b | false false");
  });
});
