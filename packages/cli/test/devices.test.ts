import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Run } from "#devices";
import {
  client,
  launches,
  nativeDevices,
  startActivity,
  targets,
} from "#devices";

const emptyHome = mkdtempSync(path.join(tmpdir(), "nativium-home-"));
beforeEach(() => {
  vi.stubEnv("HOME", emptyHome);
  vi.stubEnv("USERPROFILE", emptyHome);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  rmSync(emptyHome, { recursive: true, force: true });
});

const SIMCTL = JSON.stringify({
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [
      { name: "iPhone 17", udid: "AAAA-1111", state: "Booted" },
      { name: "iPhone 17 Pro", udid: "BBBB-2222", state: "Shutdown" },
      { name: "iPad Air", udid: "CCCC-3333", state: "Shutdown" },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-26-1": [
      { name: "iPad Air", udid: "DDDD-4444", state: "Shutdown" },
    ],
  },
});

function mock(outputs: Record<string, string>): Run {
  return async (command, args) => {
    const output = outputs[[command, ...args].join(" ")];
    if (output == null)
      throw new Error(`unexpected ${command} ${args.join(" ")}`);
    return output;
  };
}

const failing: Run = async () => {
  throw new Error("ENOENT");
};

const run = mock({
  "xcrun simctl list devices available -j": SIMCTL,
  "adb devices":
    "List of devices attached\nemulator-5586\tdevice\nemulator-5588\toffline\n",
  "adb -s emulator-5586 emu avd name": "Pixel_9\r\nOK\r\n",
});

describe("nativeDevices", () => {
  it("lists simulators and the emulators that adb can reach", async () => {
    expect(await nativeDevices(run)).toEqual([
      { platform: "ios", name: "iPhone 17", id: "AAAA-1111", running: true },
      {
        platform: "ios",
        name: "iPhone 17 Pro",
        id: "BBBB-2222",
        running: false,
      },
      { platform: "ios", name: "iPad Air", id: "CCCC-3333", running: false },
      { platform: "ios", name: "iPad Air", id: "DDDD-4444", running: false },
      {
        platform: "android",
        name: "Pixel_9",
        id: "emulator-5586",
        running: true,
      },
    ]);
  });

  it("treats a missing xcrun or adb as no devices", async () => {
    expect(await nativeDevices(failing)).toEqual([]);
  });
});

vi.stubEnv("HOME", emptyHome);
vi.stubEnv("USERPROFILE", emptyHome);
const devices = await nativeDevices(run);
vi.unstubAllEnvs();

function ids(found: ReturnType<typeof launches>): Array<string> {
  return found.map((device) => device.id);
}

describe("launches", () => {
  it.each([
    ["a simulator name", "iPhone 17 Pro", "BBBB-2222"],
    ["a simulator UDID", "AAAA-1111", "AAAA-1111"],
    ["an emulator serial", "emulator-5586", "emulator-5586"],
    ["an AVD name", "Pixel_9", "emulator-5586"],
  ])("matches %s", (_, on, id) => {
    expect(ids(launches(devices, [], [on]))).toEqual([id]);
  });

  it("picks the running device on each platform without --on", () => {
    expect(ids(launches(devices, ["ios", "android"]))).toEqual([
      "AAAA-1111",
      "emulator-5586",
    ]);
  });

  it("uses --on on its own platform and the running device on the others", () => {
    expect(ids(launches(devices, ["ios", "android"], ["Pixel_9"]))).toEqual([
      "AAAA-1111",
      "emulator-5586",
    ]);
    expect(ids(launches(devices, ["android"], ["iPhone 17 Pro"]))).toEqual([
      "emulator-5586",
      "BBBB-2222",
    ]);
  });

  it("takes one --on per platform and checks every name", () => {
    expect(
      ids(launches(devices, [], ["iPhone 17 Pro", "emulator-5586"])),
    ).toEqual(["BBBB-2222", "emulator-5586"]);
    expect(() => launches(devices, [], ["iPhone 17", "iPhone 17 Pro"])).toThrow(
      "--on names two iOS simulators (iPhone 17 (AAAA-1111) and iPhone 17 Pro (BBBB-2222)); pass --on once per platform",
    );
    expect(() => launches(devices, ["ios"], ["iPhone 17", "Galaxy"])).toThrow(
      "no simulator, emulator, or phone matches Galaxy",
    );
  });

  it("lists what's running when nothing matches", () => {
    expect(() => launches(devices, ["ios"], ["Galaxy"])).toThrow(
      "no simulator, emulator, or phone matches Galaxy; running: iPhone 17 (AAAA-1111), Pixel_9 (emulator-5586)",
    );
  });

  it("asks for a UDID when a name matches more than one simulator", () => {
    expect(() => launches(devices, [], ["iPad Air"])).toThrow(
      "2 devices match iPad Air (CCCC-3333, DDDD-4444); pick one by its ID with --on",
    );
  });

  it("asks for --on when more than one device is running", () => {
    const booted = devices.map((device) => ({ ...device, running: true }));
    expect(() => launches(booted, ["ios"])).toThrow("pick one with --on");
  });

  it("explains how to start one when none is running", () => {
    expect(() => launches([], ["android"])).toThrow(
      "no Android emulator is running",
    );
  });
});

describe("targets", () => {
  const connected = [
    { name: "iPhone 17", platform: "ios" },
    { name: "Pixel_9", platform: "android" },
    { name: "chromium", platform: "web" },
  ];

  it.each([
    ["a platform", "ios", "ios"],
    ["a connected device's name", "chromium", "chromium"],
    ["a simulator UDID", "AAAA-1111", "iPhone 17"],
    ["an emulator serial", "emulator-5586", "Pixel_9"],
    ["nothing it knows", "Galaxy", "Galaxy"],
  ])("resolves %s", async (_, on, name) => {
    expect(await targets([on], connected, run)).toEqual([name]);
  });

  it("leaves no target alone without asking simctl or adb", async () => {
    expect(await targets([], connected, failing)).toEqual([]);
    expect(await targets(["ios", "chromium"], connected, failing)).toEqual([
      "ios",
      "chromium",
    ]);
  });
});

describe("client", () => {
  const ours = "dev.nativium.devapp.todo";
  const stale = [
    {
      name: "sn-android",
      platform: "android",
      app: "dev.nativium.devapp",
      id: "1",
    },
    { name: "sn-android", platform: "android", app: ours, id: "2" },
    {
      name: "sn-android",
      platform: "android",
      app: "dev.nativium.devapp.feed",
      id: "3",
    },
  ];

  it("picks the client of the current project when one device has several", () => {
    expect(client(stale, undefined, [ours])).toBe("2");
    expect(client(stale, "android", [ours])).toBe("2");
    expect(client(stale, "sn-android", [ours])).toBe("2");
  });

  it("picks the newest connection when no client's app matches", () => {
    expect(client(stale, "sn-android", ["dev.nativium.devapp.kit"])).toBe("3");
    expect(client(stale, undefined, [])).toBe("3");
  });

  it("leaves a single client and separate devices to the hub", () => {
    expect(client(stale.slice(0, 1), "android", [ours])).toBe("android");
    const mixed = [
      ...stale,
      { name: "sn-ios", platform: "ios", app: ours, id: "4" },
    ];
    expect(client(mixed, undefined, [ours])).toBeUndefined();
    expect(client(mixed, "android", [ours])).toBe("2");
    expect(client(mixed, "sn-ios", [ours])).toBe("sn-ios");
  });
});

describe("leased emulators", () => {
  const home = mkdtempSync(path.join(tmpdir(), "nativium-devices-"));
  mkdirSync(path.join(home, ".config", "nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config", "nativium", "emulators.json"),
    JSON.stringify({ ports: { "sn-android": 5584, "sn-android-2": 5582 } }),
  );
  const asked: Array<string> = [];
  const shared: Run = async (command, args) => {
    const line = [command, ...args].join(" ");
    asked.push(line);
    if (line === "adb devices")
      return "List of devices attached\nemulator-5584\tdevice\nemulator-5582\tdevice\nemulator-5590\tdevice\nemulator-5592\tdevice\n";
    if (line.endsWith("emu avd name")) return "sn-android\r\nOK\r\n";
    throw new Error(`unexpected ${line}`);
  };

  beforeEach(() => {
    asked.length = 0;
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it("names leased emulators by lease and the others by serial when they share an AVD", async () => {
    const found = await nativeDevices(shared, ["android"]);
    expect(found.map((device) => [device.name, device.id])).toEqual([
      ["sn-android", "emulator-5584"],
      ["sn-android-2", "emulator-5582"],
      ["emulator-5590", "emulator-5590"],
      ["emulator-5592", "emulator-5592"],
    ]);
    expect(asked).not.toContain("adb -s emulator-5582 emu avd name");
    expect(() => launches(found, [], ["sn-android-2"])).toThrow(
      "sn-android-2 (emulator-5582) is shared through the scheduler and this process holds no lease for it",
    );
    vi.stubEnv("NATIVIUM_SCHEDULER_DEVICES", "sn-android-2");
    expect(ids(launches(found, [], ["sn-android-2"]))).toEqual([
      "emulator-5582",
    ]);
    expect(() => launches(found, [], ["sn-android-"])).toThrow(
      "no simulator, emulator, or phone matches sn-android-",
    );
    expect(
      await targets(
        ["emulator-5582"],
        [
          { name: "sn-android", platform: "android" },
          { name: "sn-android-2", platform: "android" },
        ],
        shared,
      ),
    ).toEqual(["sn-android-2"]);
  });
});

describe("starting an Android activity", () => {
  it("quotes each extra so that the device shell keeps a name with spaces whole", () => {
    expect(
      startActivity("33151JEGR32228", "dev.nativium.counter/.Dev", {
        nativiumServer: "http://localhost:5173/",
        nativiumDevice: "Ada's Pixel 6a",
      }),
    ).toEqual([
      "-s",
      "33151JEGR32228",
      "shell",
      "am",
      "start",
      "-S",
      "-n",
      "dev.nativium.counter/.Dev",
      "--es",
      "nativiumServer",
      "'http://localhost:5173/'",
      "--es",
      "nativiumDevice",
      String.raw`'Ada'\''s Pixel 6a'`,
    ]);
  });
});
