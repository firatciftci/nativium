import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { EXIT, runSuite } from "./device-run.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "device-health-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const tools = path.join(folder, "platform-tools");
mkdirSync(tools);
const fakes = {
  [path.join(tools, "adb")]: `#!/bin/sh
if [ "$(cat "${path.join(folder, "android-state")}")" = up ]; then echo device; else echo "error: device '$2' not found" >&2; exit 1; fi
`,
  [path.join(folder, "xcrun")]: String.raw`#!/bin/sh
case "$(cat "${path.join(folder, "ios-state")}")" in
  up) state=Booted ;;
  down) state=Shutdown ;;
  *) echo '{"devices":{}}'; exit 0 ;;
esac
echo "{\"devices\":{\"iOS 27.3\":[{\"udid\":\"U1\",\"state\":\"$state\"}]}}"
`,
};
for (const [file, text] of Object.entries(fakes)) {
  writeFileSync(file, text);
  chmodSync(file, 0o755);
}

const platforms = {
  android: { SN_DEVICE: "sn-android", ANDROID_SERIAL: "emulator-5554" },
  ios: { SN_DEVICE: "sn-ios", SN_SIMULATOR_UDID: "U1" },
};

async function suite(
  platform: keyof typeof platforms,
  during: string,
  after: string,
): Promise<{ result: string; reason?: string }> {
  const state = path.join(folder, `${platform}-state`);
  writeFileSync(state, during);
  const script = path.join(folder, "suite.ts");
  writeFileSync(
    script,
    `
import { writeFileSync } from "node:fs";
import { lossDuring } from ${JSON.stringify(path.join(import.meta.dirname, "device-health.ts"))};
try {
  lossDuring("drive eval");
  throw lossDuring("drive tap") ?? new Error("selected: DIFFERS");
} finally {
  writeFileSync(${JSON.stringify(state)}, ${JSON.stringify(after)});
}
`,
  );
  for (const key of ["SN_DEVICE", "ANDROID_SERIAL", "SN_SIMULATOR_UDID"])
    vi.stubEnv(key, undefined);
  const env = {
    ...platforms[platform],
    ANDROID_HOME: folder,
    PATH: `${folder}:${process.env.PATH ?? ""}`,
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const silenced = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, "write").mockReturnValue(true),
  );
  try {
    const { result, reason } = await runSuite("selection", [], false, script);
    return reason == null ? { result } : { result, reason };
  } finally {
    for (const spy of silenced) spy.mockRestore();
    vi.unstubAllEnvs();
  }
}

it.each(["android", "ios"] as const)(
  "keeps a red suite red on %s when its own cleanup then shuts down or deletes the device",
  async (platform) => {
    for (const after of ["down", "deleted"])
      expect(await suite(platform, "up", after)).toEqual({ result: "fail" });
  },
);

it.each([
  [
    "android",
    "deleted",
    "sn-android (emulator-5554) went away: adb get-state says error: device 'emulator-5554' not found during drive eval",
  ],
  [
    "ios",
    "down",
    "sn-ios (simulator U1) went away: its state is Shutdown during drive eval",
  ],
  [
    "ios",
    "deleted",
    "sn-ios (simulator U1) went away: its state is missing from simctl during drive eval",
  ],
] as const)(
  "names a %s device that was %s when the suite failed, and exits 75",
  async (platform, during, reason) => {
    const judged = await suite(platform, during, during);
    expect(judged).toEqual({ result: "infra", reason });
    expect(EXIT.infra).toBe(75);
  },
);
