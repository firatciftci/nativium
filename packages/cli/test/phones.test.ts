import { withToken } from "@nativium/core/internal/dev";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
import { launches, nativeDevices } from "#devices";
import { devBuildSettings } from "#ios";
import {
  connectLink,
  developmentTeams,
  iphoneStamp,
  lanAddress,
  launchOnIphone,
  onHost,
  phoneDevAppId,
  pickTeam,
  qrCode,
  recordInstall,
} from "#phones";

const emptyHome = mkdtempSync(path.join(tmpdir(), "nativium-home-"));
beforeEach(() => {
  vi.stubEnv("HOME", emptyHome);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  rmSync(emptyHome, { recursive: true, force: true });
});

const CERTIFICATES = readFileSync(
  path.join(import.meta.dirname, "fixtures", "apple-development.pem"),
  "utf8",
);

const DEVICECTL = JSON.stringify({
  result: {
    devices: [
      {
        properties: {
          connection: { pairingState: "paired", transportType: "wired" },
          hardware: {
            fidelity: "physical",
            osPlatform: "iOS",
            udid: "00008150-000A",
          },
          state: { name: "Ada's iPhone" },
        },
      },
      {
        properties: {
          connection: { pairingState: "unpaired" },
          hardware: { fidelity: "physical", osPlatform: "iOS", udid: "X-1" },
          state: { name: "Someone's iPhone" },
        },
      },
      {
        properties: {
          connection: { pairingState: "paired" },
          hardware: { fidelity: "physical", osPlatform: "macOS", udid: "M-1" },
          state: { name: "Mac" },
        },
      },
      {
        properties: {
          connection: { pairingState: "paired" },
          hardware: { fidelity: "simulated", osPlatform: "iOS", udid: "S-1" },
          state: { name: "iPhone 17" },
        },
      },
    ],
  },
});

function recorder(outputs: Record<string, string>): {
  run: Run;
  calls: Array<string>;
} {
  const calls: Array<string> = [];
  return {
    calls,
    run: async (command, args) => {
      const line = [command, ...args].join(" ");
      calls.push(line);
      const output = outputs[line];
      if (output == null) throw new Error(`unexpected ${line}`);
      return output;
    },
  };
}

const LISTS = {
  "xcrun simctl list devices available -j": JSON.stringify({
    devices: { ios: [{ name: "iPhone 17", udid: "S-1", state: "Booted" }] },
  }),
  "xcrun devicectl list devices -q --omit-deprecated-fields-in-json --json-output -":
    DEVICECTL,
  "adb devices":
    "List of devices attached\nemulator-5586\tdevice\n2A111FDH200ABC\tdevice\n",
  "adb -s emulator-5586 emu avd name": "Pixel_9\r\nOK\r\n",
  "adb -s 2A111FDH200ABC shell getprop ro.product.model": "Pixel 6a\n",
};

describe("phones", () => {
  it("lists paired iPhones and Android phones next to simulators and emulators", async () => {
    const { run } = recorder(LISTS);
    expect(await nativeDevices(run)).toEqual([
      { platform: "ios", name: "iPhone 17", id: "S-1", running: true },
      {
        platform: "ios",
        name: "Ada's iPhone",
        id: "00008150-000A",
        running: true,
        isPhone: true,
      },
      {
        platform: "android",
        name: "Pixel_9",
        id: "emulator-5586",
        running: true,
      },
      {
        platform: "android",
        name: "Pixel 6a",
        id: "2A111FDH200ABC",
        running: true,
        isPhone: true,
      },
    ]);
  });

  it("launches on a phone only when --on names it", async () => {
    const { run } = recorder(LISTS);
    const devices = await nativeDevices(run);
    expect(
      launches(devices, ["ios", "android"]).map((device) => device.id),
    ).toEqual(["S-1", "emulator-5586"]);
    expect(
      launches(devices, [], ["Ada's iPhone", "Pixel 6a"]).map(
        (device) => device.id,
      ),
    ).toEqual(["00008150-000A", "2A111FDH200ABC"]);
    expect(() =>
      launches(
        devices.filter((device) => device.isPhone === true),
        ["ios"],
      ),
    ).toThrow("no iOS simulator is running");
  });

  it("signs a phone's dev app with the team and builds for that phone", () => {
    expect(
      devBuildSettings({ udid: "00008150-000A", team: "ABCDE12345" }),
    ).toEqual([
      "-destination",
      "id=00008150-000A",
      "-allowProvisioningUpdates",
      "DEVELOPMENT_TEAM=ABCDE12345",
      "CODE_SIGN_STYLE=Automatic",
    ]);
    expect(devBuildSettings()).toContain("generic/platform=iOS Simulator");
    expect(phoneDevAppId("dev.nativium.devapp.todo", "ABCDE12345")).toBe(
      "dev.nativium.devapp.todo.abcde12345",
    );
  });

  it("finds the teams of the unexpired Apple Development certificates", async () => {
    const { run } = recorder({
      "security find-certificate -a -p -c Apple Development": CERTIFICATES,
    });
    expect(await developmentTeams(run)).toEqual(["ABCDE12345", "ZYXWV98765"]);
    await expect(pickTeam(run, undefined, undefined)).rejects.toThrow(
      "certificates for 2 Apple development teams (ABCDE12345, ZYXWV98765); pick one with --team",
    );
    expect(await pickTeam(run, "GIVEN00000", "SETTING000")).toBe("GIVEN00000");
    expect(await pickTeam(run, undefined, "SETTING000")).toBe("SETTING000");
    const single = recorder({
      "security find-certificate -a -p -c Apple Development": `${
        CERTIFICATES.split("-----END CERTIFICATE-----", 1)[0]
      }-----END CERTIFICATE-----\n`,
    });
    expect(await pickTeam(single.run, undefined, undefined)).toBe("ABCDE12345");
    await expect(
      pickTeam(recorder({}).run, undefined, undefined),
    ).rejects.toThrow("the keychain has no Apple Development certificate");
  });

  it("reinstalls on a phone unless the same build is still there", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "nativium-phones-"));
    try {
      const info =
        "xcrun devicectl device info apps --device P-1 --bundle-id dev.app -q --json-output -";
      const present = recorder({
        [info]: JSON.stringify({
          result: { apps: [{ bundleIdentifier: "dev.app" }] },
        }),
      });
      expect(await iphoneStamp(present.run, root, "P-1", "dev.app")).toBe("");
      expect(present.calls).toEqual([]);
      recordInstall(root, "P-1", "dev.app", "stamp-1");
      expect(await iphoneStamp(present.run, root, "P-1", "dev.app")).toBe(
        "stamp-1",
      );
      expect(await iphoneStamp(present.run, root, "P-1", "other.app")).toBe("");
      const deleted = recorder({
        [info]: JSON.stringify({ result: { apps: [] } }),
      });
      expect(await iphoneStamp(deleted.run, root, "P-1", "dev.app")).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("launches the dev app on an iPhone with the server and the device's name", async () => {
    const { run, calls } = recorder({
      "xcrun devicectl device process launch --device P-1 --terminate-existing dev.app -- -nativiumServer http://192.168.1.20:5173/ -nativiumDevice Ada's iPhone":
        "",
    });
    await launchOnIphone(
      run,
      "P-1",
      "dev.app",
      "http://192.168.1.20:5173/",
      "Ada's iPhone",
    );
    expect(calls).toHaveLength(1);
  });
});

function info(address: string, isInternal = false) {
  return {
    address,
    netmask: "255.255.255.0",
    family: "IPv4" as const,
    mac: "00:00:00:00:00:00",
    internal: isInternal,
    cidr: null,
  };
}

describe("the local network", () => {
  it("picks the Wi-Fi or Ethernet address over loopback, VPNs, and link-local addresses", () => {
    expect(
      lanAddress({
        lo0: [info("127.0.0.1", true)],
        utun4: [info("100.64.0.3")],
        bridge100: [info("192.168.64.1")],
        en7: [info("169.254.10.2")],
        en0: [info("192.168.1.20")],
      }),
    ).toBe("192.168.1.20");
    expect(lanAddress({ lo0: [info("127.0.0.1", true)] })).toBeNull();
  });

  it("carries the server's token in the link", () => {
    const link = connectLink(
      withToken("http://192.168.1.20:5173/", "a-token-of-22-letters-x"),
    );
    expect(new URL(link).searchParams.get("url")).toBe(
      "http://192.168.1.20:5173/?token=a-token-of-22-letters-x",
    );
  });

  it("puts the address in the server's URL and links the dev app to it", () => {
    const url = onHost("http://localhost:5173/", "192.168.1.20");
    expect(url).toBe("http://192.168.1.20:5173/");
    expect(connectLink(url)).toBe(
      "nativium-dev://connect?url=http%3A%2F%2F192.168.1.20%3A5173%2F",
    );
    const code = qrCode(connectLink(url));
    expect(code.split("\n").length).toBeGreaterThan(10);
    expect(code).toMatch(/[▀▄█]/);
  });
});
