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
import { describe, it } from "vitest";
import type { Run } from "./scheduler-fixture.ts";
import { cluster, fakeDevices, within } from "./scheduler-fixture.ts";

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
    ...(plant === "no-release" ? [] : ["--wait", "40"]),
    "--",
    "true",
  ]);
  const heldExit = await within(held.done, 6000);
  rmSync(stuckFile);
  const released = scheduler.run(["--device", "sn-c", "--", "true"]);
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

async function unansweredCheck(
  plant: string,
  muted: "none" | "first" | "second",
): Promise<{
  isStopped: boolean;
  isOverlayLeft: boolean;
  nextSaw: string | null;
  output: string;
}> {
  const scheduler = await cluster(plant);
  const { state, env } = fakeDevices(scheduler.root);
  const overlays = path.join(scheduler.root, "emulator-tmp");
  const overlay = path.join(overlays, "sn-a", "emulator-x.qcow2");
  const unit = path.join(state, "units", "emu@sn-a");
  const next = path.join(scheduler.root, "next");
  mkdirSync(path.dirname(overlay), { recursive: true });
  await scheduler.worker("w1", {
    devices: "sn-a=android:1",
    unit: "emu@",
    emulatorTmp: overlays,
    env,
  });
  if (muted !== "none")
    writeFileSync(
      path.join(state, muted === "first" ? "mute-1" : "mute-2"),
      "",
    );
  if (muted === "second") writeFileSync(path.join(state, "stuck-unit"), "");
  const run = scheduler.run([
    "--device",
    "sn-a",
    "--",
    "sh",
    "-c",
    `${scheduler.root}/bin/systemctl --user start emu@sn-a && touch ${overlay}`,
  ]);
  await within(run, 20_000);
  const seen = {
    isStopped: !existsSync(unit),
    isOverlayLeft: existsSync(overlay),
  };
  const following = scheduler.run([
    "--device",
    "sn-a",
    "--wait",
    "40",
    "--",
    "sh",
    "-c",
    `if [ -e ${unit} ]; then echo up; else echo down; fi > ${next}`,
  ]);
  await within(following, 20_000);
  scheduler.stop();
  return {
    ...seen,
    nextSaw: existsSync(next) ? readFileSync(next, "utf8").trim() : null,
    output: `${run.output()}\n${following.output()}`,
  };
}

describe("the scheduler", () => {
  it("stops a leased emulator before it deletes its overlays when the check whether it runs gives no answer, and the control that takes no answer for a no deletes them under the running emulator and passes the device on", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      unansweredCheck("", "first"),
      unansweredCheck("no-answer-as-down", "first"),
    ]);
    const { output, ...released } = kept;
    expect(released, output).toEqual({
      isStopped: true,
      isOverlayLeft: false,
      nextSaw: "down",
    });
    expect(planted.isStopped, planted.output).toBe(false);
    expect(planted.nextSaw, planted.output).toBe("up");
  });

  it("holds a device back when the check after its emulator's stop gives no answer, and the control that takes no answer for a no passes it on with the emulator running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      unansweredCheck("", "second"),
      unansweredCheck("no-answer-as-down", "second"),
    ]);
    expect(kept.nextSaw, kept.output).toBeNull();
    expect(kept.isOverlayLeft, kept.output).toBe(true);
    expect(kept.output).toContain(
      "emu@sn-a still runs after systemctl --user stop",
    );
    expect(planted.nextSaw, planted.output).toBe("up");
  });

  it("passes a device on once its emulator is inactive, which systemctl says with exit code 3, and the control that takes that exit code for no answer holds it back", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      unansweredCheck("", "none"),
      unansweredCheck("exit-as-no-answer", "none"),
    ]);
    expect(kept.nextSaw, kept.output).toBe("down");
    expect(planted.nextSaw, planted.output).toBeNull();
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
});
