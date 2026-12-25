import { expect, it } from "vitest";
import { wptDifferences } from "#core-test/wasm-wpt";
import type { Check } from "./webrtc/calls.ts";
import { isHangCounted } from "./device-plants.ts";
import { expectations } from "./expectations.ts";
import { InfraError } from "./infra.ts";
import {
  bundlesOf,
  check,
  countedChange,
  driveError,
  DriveTimeout,
  failures,
  isOpenCamera,
  isPlantSeen,
  unlessGone,
  verdict,
} from "./webrtc/calls.ts";

function tolerant(): Array<string> {
  return [];
}

function strict(lines: Array<string>): Array<string> {
  return lines;
}

it("reports every calls check, by name, when one of them stops", async () => {
  const checks: Array<Check> = [
    await check("camera capture", async () => false),
    await check("loopback", async () => {
      throw new Error("ICE failed");
    }),
    await check("stats", async () => {
      throw new Error("the drive took longer than 60000 ms");
    }),
    await check("dtmf", async () => true),
  ];
  expect(failures(checks)).toEqual([
    "camera capture differs",
    "loopback stopped: ICE failed",
    "stats stopped: the drive took longer than 60000 ms",
  ]);
});

it("counts the control's planted message only when it arrives, not when the connection failed", () => {
  expect(isPlantSeen({ replies: [], state: "failed" })).toBe(false);
  expect(isPlantSeen(undefined)).toBe(false);
  expect(
    isPlantSeen({
      replies: ["ping:planted:echo", [2, 4, 6]],
      state: "connected",
    }),
  ).toBe(true);
});

it("takes the engine's fake camera, set for the WPT files, for no camera", () => {
  const camera = { state: "granted", size: [640, 480], shades: 9 };
  const back = "camera 0, facing back";
  expect(isOpenCamera({ ...camera, labels: [back] })).toBe(true);
  expect(isOpenCamera({ ...camera, labels: ["fake_device_0"] })).toBe(false);
  expect(isOpenCamera({ ...camera, labels: [] })).toBe(false);
  expect(isOpenCamera({ ...camera, shades: 1, labels: [back] })).toBe(false);
});

it("never passes a unit that ended early, and names every check that a passing one tolerated", () => {
  const matching: Check = { name: "loopback", isPassing: true };
  const stats: Check = {
    name: "stats",
    isPassing: false,
    stopped: "ICE failed",
  };
  expect(verdict([matching, stats], "", tolerant)).toEqual({
    lines: ["stats stopped: ICE failed"],
    counted: [],
    label: "calls 1/2, not matched: stats",
    isPassing: true,
  });
  expect(verdict([matching, stats], "", strict).isPassing).toBe(false);
  expect(verdict([matching], "the page closed", tolerant)).toEqual({
    lines: ["ended early: the page closed"],
    counted: ["ended early: the page closed"],
    label: "calls 1/1",
    isPassing: false,
  });
  expect(verdict([], "", tolerant).isPassing).toBe(false);
});

const RECORDED = [
  "camera capture",
  "loopback",
  "stats",
  "dtmf",
  "validation",
  "transceivers",
  "transports",
  "certificates",
  "chromium peer",
  "video playback",
  "canvas capture",
];

function recorded(failed: Array<string>): ReturnType<typeof verdict> {
  const checks = RECORDED.map((name): Check =>
    failed.includes(name)
      ? { name, isPassing: false, stopped: "ICE failed" }
      : { name, isPassing: true },
  );
  return verdict(checks, "", (lines) =>
    expectations("webrtc", "ios").judge("calls", lines),
  );
}

it("tolerates iOS checks stopped by ICE failed only in a run where two in-app peers connected, as in jobs 2589, 2621, and 2624", () => {
  for (const failed of [
    ["stats", "dtmf", "transports"],
    ["stats"],
    ["transports"],
  ])
    expect(recorded(failed).isPassing, failed.join(", ")).toBe(true);
  const connecting = ["loopback", "stats", "dtmf", "transports"];
  for (const failed of [connecting, [...connecting, "chromium peer"]])
    expect(recorded(failed)).toMatchObject({
      isPassing: false,
      lines: expect.arrayContaining([
        "no connection between two in-app peers worked",
      ]) as Array<string>,
    });
  expect(recorded(["camera capture", "stats"]).isPassing).toBe(false);
});

async function crash(): Promise<never> {
  throw new Error("the app is gone");
}

async function hangs(): Promise<never> {
  throw new DriveTimeout("the drive took longer than 90000 ms");
}

async function loseDevice(): Promise<never> {
  throw new InfraError("sn-ios went away");
}

const HUNG = { status: "timeout" as const, tests: [] };
const CHROMIUM = {
  status: 0,
  tests: [["a frame arrives", 0, null]] as Array<
    [string, number, string | null]
  >,
};

it("excuses a hung file only once the app answers again, so a crash in the last file fails even where an entry tolerates a timeout", async () => {
  const { judge } = expectations("webrtc", "ios");
  for (const name of [
    "script-transform",
    "script-write-twice-transform",
    "script-transform-sendKeyFrameRequest",
  ]) {
    const file = `webrtc-encoded-transform/${name}.https.html`;
    expect(judge(file, wptDifferences(HUNG, CHROMIUM)), file).toEqual([]);
    await expect(unlessGone(crash, crash, HUNG), file).rejects.toThrow(
      "the app is gone",
    );
  }
  await expect(unlessGone(hangs, async () => {}, HUNG)).resolves.toEqual({
    result: HUNG,
    failure: null,
  });
});

it("reports a drive error by its own message, which an entry that tolerates a timeout doesn't cover", async () => {
  const { failure } = await unlessGone(crash, async () => {}, HUNG);
  expect(failure).toBe("the drive failed: the app is gone");
  const { judge } = expectations("webrtc", "ios");
  expect(
    judge("webrtc-encoded-transform/script-transform.https.html", [
      failure ?? "",
    ]),
  ).toEqual(["the drive failed: the app is gone"]);
});

it("ends the suite as infrastructure when the device or the dev server is lost, in a WPT file and in a calls check", async () => {
  for (const message of [
    "the dev server exited with 1:",
    "the dev server at http://localhost:1/ closed the connection before answering",
  ]) {
    const lost = driveError(new Error(message));
    expect(lost).toBeInstanceOf(InfraError);
    expect(String(lost)).toBe(`InfraError: ${message}`);
  }
  await expect(unlessGone(loseDevice, async () => {}, HUNG)).rejects.toThrow(
    "sn-ios went away",
  );
  await expect(check("stats", loseDevice)).rejects.toThrow("sn-ios went away");
  const failed = new Error("ICE failed");
  expect(driveError(failed)).toBe(failed);
});

it("ties the changed message to the counted line of the check that saw it, so no other failure can stand for it", () => {
  const checks: Array<Check> = [
    { name: "loopback", isPassing: true },
    { name: "stats", isPassing: false },
    { name: "chromium peer", isPassing: false },
    { name: "retry 2", isPassing: false },
  ];
  const without = (dropped: string) =>
    verdict(checks, "", (lines) =>
      lines.filter((line) => line !== `${dropped} differs`),
    );
  const changed: Array<[string, string]> = [["retry 2", "planted"]];
  expect(countedChange(changed, verdict(checks, "", strict).counted)).toBe(
    "planted",
  );
  expect(countedChange(changed, without("chromium peer").counted)).toBe(
    "planted",
  );
  const swallowed = without("retry 2");
  expect(swallowed.isPassing).toBe(false);
  expect(countedChange(changed, swallowed.counted)).toBeUndefined();
  expect(
    countedChange([], verdict(checks, "", strict).counted),
  ).toBeUndefined();
});

function build(limit: number, plant: string): string {
  return `${limit} ${plant}`;
}

function run(bundle: string): typeof HUNG | typeof CHROMIUM {
  return bundle.includes("hang") ? HUNG : CHROMIUM;
}

it("plants the hang on the device alone, so its timeout differs from Chromium's result and is counted", () => {
  const { judge } = expectations("webrtc", "ios");
  const isSeen = ({ chromium, device }: ReturnType<typeof bundlesOf>) =>
    isHangCounted(
      run(device).status,
      judge("webrtc/toJSON.html", wptDifferences(run(device), run(chromium))),
    );
  const planted = bundlesOf(build, "hang");
  expect(isSeen(planted)).toBe(true);
  expect(isSeen({ ...planted, chromium: planted.device })).toBe(false);
  expect(bundlesOf(build, "")).toEqual({
    chromium: "50000 ",
    device: "50000 ",
  });
});
