import { execFileSync, spawnSync } from "node:child_process";
import process from "node:process";
import { describe, it, onTestFinished } from "vitest";
import { mustStart } from "./scheduler-arms-fixture.ts";
import { cluster, within } from "./scheduler-fixture.ts";
import { hasSystemd } from "./scheduler-systemd-fixture.ts";

function serviceBus(): Record<string, string> {
  const printed = execFileSync(
    "systemd-run",
    ["--user", "--quiet", "--pipe", "--wait", "/usr/bin/env"],
    { encoding: "utf8", timeout: 20_000 },
  );
  const given = new Map(
    printed.split("\n").map((line): [string, string] => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)];
    }),
  );
  const bus = given.get("DBUS_SESSION_BUS_ADDRESS");
  return {
    XDG_RUNTIME_DIR: given.get("XDG_RUNTIME_DIR") ?? "",
    ...(bus != null && { DBUS_SESSION_BUS_ADDRESS: bus }),
  };
}

async function leftRunning(
  plant: string,
): Promise<{ isUp: boolean; exits: Array<number | null>; output: string }> {
  const scheduler = await cluster(plant);
  const prefix = `nativium-test-emu-${process.pid}-${plant === "" ? "kept" : "planted"}@`;
  const unit = `${prefix}sn-a`;
  onTestFinished(() => {
    spawnSync("systemctl", ["--user", "stop", unit], { timeout: 20_000 });
  });
  await scheduler.worker("w1", {
    devices: "sn-a=android:1,sn-b=android:1",
    unit: prefix,
    env: serviceBus(),
  });
  const leasing = (device: string, command: string) =>
    scheduler.run([
      "--device",
      device,
      "--wait",
      "40",
      "--",
      "sh",
      "-c",
      `${command}echo started`,
    ]);
  const first = [
    leasing(
      "sn-a",
      `XDG_RUNTIME_DIR=/run/user/$(id -u) systemd-run --user --quiet --unit=${unit} sleep 300 && `,
    ),
    leasing("sn-b", ""),
  ];
  await Promise.all(first.map(async (run) => within(run, 20_000)));
  for (const run of first) mustStart(run.output());
  const isUp =
    spawnSync("systemctl", ["--user", "is-active", "--quiet", unit]).status ===
    0;
  const next = [leasing("sn-a", ""), leasing("sn-b", "")];
  const exits = await Promise.all(next.map(async (run) => within(run, 20_000)));
  for (const [index, run] of next.entries())
    if (exits[index] === 0) mustStart(run.output());
  scheduler.stop();
  return {
    isUp,
    exits,
    output: [...first, ...next].map((run) => run.output()).join("\n"),
  };
}

describe("the scheduler", () => {
  it.runIf(hasSystemd)(
    "stops an emulator's unit a job left running and passes on a device whose emulator never ran, asking the real user manager with the environment a deployed worker has, and the control that asks without the way to its bus gets no answer and holds both devices back",
    { timeout: 120_000 },
    async ({ expect }) => {
      const kept = await leftRunning("");
      expect(kept.isUp, kept.output).toBe(false);
      expect(kept.exits, kept.output).toEqual([0, 0]);
      expect(kept.output).toMatch(
        /scheduler: stopped nativium-test-emu-\d+-kept@sn-a, which the job that leased sn-a left behind/,
      );
      expect(kept.output).not.toContain("infrastructure failure");
      const planted = await leftRunning("unit-without-bus");
      expect(planted.exits, planted.output).toEqual([75, 75]);
      expect(planted.isUp, planted.output).toBe(true);
      expect(planted.output).toMatch(
        /systemctl --user didn't say whether nativium-test-emu-\d+-planted@sn-b still runs: Failed to connect[^\n]*; sn-b stays held back until it passes/,
      );
    },
  );
});
