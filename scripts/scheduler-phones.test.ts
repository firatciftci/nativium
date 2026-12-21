import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  fakeDevices,
  mayRunOut,
} from "./scheduler-fixture.ts";

async function phoneRun(
  plant: string,
  isAttached: boolean,
): Promise<{
  exit: number | null;
  log: string;
  left: Array<string>;
  attached: { exit: number | null; log: string };
}> {
  const scheduler = await cluster(plant);
  const devices = fakeDevices(scheduler.root);
  const serial = "PHONE1";
  const attach = (): void => {
    mkdirSync(path.join(devices.state, "adb", serial));
    for (const app of ["com.example.counter", "com.example.owner"])
      writeFileSync(path.join(devices.state, "adb", serial, app), "");
  };
  if (isAttached) attach();
  writeFileSync(
    path.join(scheduler.root, "w1-phones.json"),
    JSON.stringify({ "sn-phone": { platform: "android", id: serial } }),
  );
  await scheduler.worker("w1", { env: devices.env });
  const spec = {
    class: "device",
    devices: ["sn-phone"],
    command: [
      "sh",
      "-c",
      'cat "$NATIVIUM_JOB_DEVICES"; echo "app android PHONE1 com.example.counter" >> "$NATIVIUM_JOB_DEVICES"',
    ],
  };
  const result = await scheduler.submit(spec);
  if (!isAttached) attach();
  const attached = isAttached ? result : await scheduler.submit(spec);
  scheduler.stop();
  const folder = path.join(devices.state, "adb", serial);
  return {
    ...result,
    attached,
    left: existsSync(folder)
      ? ["com.example.counter", "com.example.owner"].filter((app) =>
          existsSync(path.join(folder, app)),
        )
      : [],
  };
}

async function idleRun(
  plant: string,
  window: number,
): Promise<{
  exit: number | null;
  log: string;
  calls: Array<string>;
  waited: number;
}> {
  const scheduler = await cluster(plant);
  const devices = fakeDevices(scheduler.root);
  for (const serial of ["PHONE1", "PHONE2"])
    mkdirSync(path.join(devices.state, "adb", serial));
  writeFileSync(
    path.join(scheduler.root, "w1-phones.json"),
    JSON.stringify({
      "sn-phone": {
        platform: "android",
        id: "PHONE1",
        idle: ["shell", "cmd", "display", "power-off", "0"],
      },
      "sn-other": { platform: "android", id: "PHONE2" },
    }),
  );
  await scheduler.worker("w1", { env: devices.env });
  const log = path.join(devices.state, "adb.log");
  const read = (): string => (existsSync(log) ? readFileSync(log, "utf8") : "");
  const started = performance.now();
  await mayRunOut(
    "the control never runs the idle command",
    didHappen(() => read().includes("PHONE1 shell cmd"), window),
  );
  const first = performance.now() - started;
  const result = await scheduler.submit({
    class: "device",
    devices: ["sn-phone"],
    command: [
      "sh",
      "-c",
      `echo leased >> ${log}; sleep 8; echo released >> ${log}`,
    ],
  });
  const released = performance.now();
  await mayRunOut(
    "the control never runs the idle command",
    didHappen(
      () =>
        read().split("released\n", 2)[1]?.includes("PHONE1 shell cmd") === true,
      window,
    ),
  );
  scheduler.stop();
  const calls = read()
    .split("\n")
    .filter((line) => /^(?:PHONE\d shell cmd|leased|released)/.test(line))
    .filter((line, index, all) => index === 0 || line !== all[index - 1]);
  const waited = Math.max(first, performance.now() - released);
  return { ...result, calls, waited };
}

describe("phone leases", () => {
  it("runs a phone's idle adb command while no job leases it and never during a lease, only for the phone that declares one, and the control never runs it", async ({
    expect,
  }) => {
    const kept = await idleRun("", 30_000);
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.calls).toEqual([
      "PHONE1 shell cmd display power-off 0",
      "leased",
      "released",
      "PHONE1 shell cmd display power-off 0",
    ]);
    const planted = await idleRun("phone-idle", 3 * kept.waited + 2000);
    expect(planted.exit, planted.log).toBe(0);
    expect(planted.calls).toEqual(["leased", "released"]);
  });

  it("names the phone in NATIVIUM_JOB_DEVICES before the command starts and uninstalls only the apps the job registered; the planted cleanup removes the owner's app too", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      phoneRun("", true),
      phoneRun("phone-cleanup", true),
    ]);
    expect(kept.exit, kept.log).toBe(0);
    expect(kept.log).toMatch(/^android PHONE1$/m);
    expect(kept.left).toEqual(["com.example.owner"]);
    expect(planted.exit, planted.log).toBe(0);
    expect(planted.log).toMatch(/^android PHONE1$/m);
    expect(planted.left).toEqual([]);
  });

  it("ends a job whose phone is missing as an infrastructure failure naming it; the planted control runs it", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      phoneRun("", false),
      phoneRun("phone-check", false),
    ]);
    expect(kept.exit, kept.log).toBe(75);
    expect(kept.log).toContain(
      "phone sn-phone (PHONE1) on w1-host isn't attached to adb as a device",
    );
    expect(kept.attached.exit, kept.attached.log).toBe(0);
    expect(kept.attached.log).toMatch(/^android PHONE1$/m);
    expect(planted.exit, planted.log).toBe(0);
    expect(planted.log).toMatch(/^android PHONE1$/m);
  });
});
