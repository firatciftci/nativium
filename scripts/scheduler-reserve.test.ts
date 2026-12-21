import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { measuredGates, placed } from "./scheduler-arms-fixture.ts";
import { cluster, CREDENTIAL, reached, within } from "./scheduler-fixture.ts";

async function selectedReserve(
  plant: string,
  { isSwitchedOn, hasLinux }: { isSwitchedOn: boolean; hasLinux: boolean },
): Promise<string> {
  const scheduler = await cluster(plant);
  if (isSwitchedOn) writeFileSync(path.join(scheduler.root, "muktedir"), "");
  if (hasLinux) await scheduler.worker("lin", { dims: "os=linux" });
  await scheduler.worker("mac", {
    dims: "os=darwin",
    memory: 4000,
    parts: "mac part=300/full part=700,hosts=1000",
  });
  await delay(500);
  const line =
    scheduler
      .status()
      .split("\n")
      .find((text) => text.startsWith("worker mac ")) ?? "";
  scheduler.stop();
  return /with (\d+ MB) reserved/.exec(line)?.[1] ?? line;
}

async function reserveSwitch(
  plant: string,
): Promise<{ before: string; after: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { memory: 1000, parts: "probe=500" });
  const reserved = (): string =>
    /reserved for the gate \([^)]*\)/.exec(scheduler.status())?.[0] ?? "";
  const before = reserved();
  await measuredGates(plant, scheduler);
  const after = reserved();
  scheduler.stop();
  return { before, after };
}

async function reservedForGate(plant: string): Promise<string> {
  const scheduler = await measuredGates(plant);
  const file = path.join(scheduler.root, "order");
  const job = (label: string, seconds: number): Array<string> => [
    "--",
    "sh",
    "-c",
    `echo ${label} >> ${file}; sleep ${seconds}`,
  ];
  const first = scheduler.run([
    "--class",
    "device",
    "--mem",
    "400",
    ...job("device", 4),
  ]);
  await reached(
    () => existsSync(file),
    10_000,
    () => scheduler.status(),
  );
  const second = scheduler.run([
    "--class",
    "device",
    "--mem",
    "400",
    ...job("device", 0),
  ]);
  const running = await placed(scheduler, [first, second]);
  const gate = scheduler.run(
    ["--class", "gate", "--mem", "500", ...job("gate", 0)],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(gate, 10_000);
  await Promise.all([first.done, second.done]);
  scheduler.stop();
  return `${running} running before the gate: ${readFileSync(file, "utf8").trim().replaceAll("\n", " ")}`;
}

describe("the scheduler", () => {
  it("reserves the alternative the muktedir switch selects: the mac part when it's on with a Linux worker online, and the full part when it's off or no Linux worker is online, and the control that reserves every alternative's largest reserves the full part when it's on", async ({
    expect,
  }) => {
    const [on, off, offline, planted] = await Promise.all([
      selectedReserve("", { isSwitchedOn: true, hasLinux: true }),
      selectedReserve("", { isSwitchedOn: false, hasLinux: true }),
      selectedReserve("", { isSwitchedOn: true, hasLinux: false }),
      selectedReserve("reserve-every-alternative", {
        isSwitchedOn: true,
        hasLinux: true,
      }),
    ]);
    expect([on, off, offline]).toEqual(["1300 MB", "1700 MB", "1700 MB"]);
    expect(planted).toBe("1700 MB");
  });

  it("keeps a reservation for the gate on each host, so a gate starts beside running device jobs, and the control without it makes the gate wait them out", async ({
    expect,
  }) => {
    expect(await reservedForGate("no-reserve-borrow")).toBe(
      "1 running before the gate: device gate device",
    );
    expect(await reservedForGate("no-reserve-borrow,no-gate-reserve")).toBe(
      "2 running before the gate: device device gate",
    );
  });

  it("seeds each gate part's estimate until five of its runs are measured, then 1.1 times their largest peak, shown in status, and the control that never switches keeps the seed", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      reserveSwitch(""),
      reserveSwitch("unmeasured-reserve"),
    ]);
    expect(kept.before).toBe(
      "reserved for the gate (probe 500 MB, seed, 0 of 5 measured)",
    );
    const measured =
      /^reserved for the gate \(probe \d+ MB, 1\.1 × (\d+) MB from 5 gates at its 100 MB request\)$/.exec(
        kept.after,
      );
    expect(Number(measured?.[1])).toBeGreaterThan(250);
    expect(planted.after).toBe(
      "reserved for the gate (probe 500 MB, seed, 5 of 5 measured at its 100 MB request)",
    );
  });
});
