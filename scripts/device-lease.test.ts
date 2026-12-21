import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "vitest";
import { SUITES } from "./device-suites.ts";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "packages/cli/src/cli.ts");
const scratch = mkdtempSync(path.join(os.tmpdir(), "device-lease-"));
const home = path.join(scratch, "home");
const sdk = path.join(scratch, "sdk");
const bin = path.join(sdk, "platform-tools");
const UDID = "0A0A0A0A-1111-2222-3333-444444444444";
const GOLDEN = "0B0B0B0B-1111-2222-3333-444444444444";
const UNKNOWN = "0C0C0C0C-1111-2222-3333-444444444444";
const PHONE = "PIXEL0000";
const IPHONE = "00008030-0001";

mkdirSync(path.join(home, ".local/share/nativium/scheduler"), {
  recursive: true,
});
mkdirSync(path.join(home, ".config/nativium"), { recursive: true });
writeFileSync(
  path.join(home, ".config/nativium/phones.json"),
  JSON.stringify({
    "sn-pixel-6a": { platform: "android", id: PHONE },
    "sn-iphone-11": { platform: "ios", id: IPHONE },
  }),
);
writeFileSync(
  path.join(home, ".config/nativium/emu-sn-android.env"),
  "PORT=5584\n",
);
writeFileSync(
  path.join(home, ".config/nativium/emu-sn-android-2.env"),
  "PORT=5582\n",
);
mkdirSync(bin, { recursive: true });
writeFileSync(
  path.join(bin, "adb"),
  String.raw`#!/bin/sh
case "$*" in
  devices) printf 'List of devices attached\nemulator-5584\tdevice\nemulator-5582\tdevice\n'; [ -z "$SN_PHONE" ] || printf '%s\tdevice\n' "$SN_PHONE" ;;
  "-s emulator-"*" emu avd name") printf 'sn-android\nOK\n' ;;
  "-s emulator-"*" shell getprop ro.kernel.qemu") echo 1 ;;
  *) echo "adb $*" >> "$TOUCHED"; echo "fake adb" >&2; exit 3 ;;
esac
`,
  { mode: 0o755 },
);
writeFileSync(
  path.join(bin, "xcrun"),
  `#!/bin/sh
case "$*" in
  "simctl list "*) echo '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-27-0":[{"name":"sn-run-1-job-7","udid":"${UDID}","state":"Booted"},{"name":"sn-ios","udid":"${GOLDEN}","state":"Shutdown"}]}}' ;;
  "devicectl list "*) echo '{}' ;;
  *) echo "xcrun $*" >> "$TOUCHED"; echo "fake xcrun" >&2; exit 3 ;;
esac
`,
  { mode: 0o755 },
);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

type Platform = "ios" | "android";

const NAMES = {
  ios: { SN_DEVICE: "sn-run-1-job-7", SN_SIMULATOR_UDID: UDID },
  android: { SN_DEVICE: "sn-android", ANDROID_SERIAL: "emulator-5584" },
};

const OTHER_JOB = {
  NATIVIUM_SCHEDULER_JOB: "8",
  NATIVIUM_SCHEDULER_DEVICES: "sn-ios sn-android-2",
};

async function start(
  args: Array<string>,
  env: Record<string, string>,
  cwd = root,
): Promise<{ code: number | null; said: string; touched: string }> {
  const log = path.join(mkdtempSync(path.join(scratch, "run-")), "touched");
  const child = spawn(process.execPath, args, {
    cwd,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      HOME: home,
      ANDROID_HOME: sdk,
      TOUCHED: log,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  const said: Array<string> = [];
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (text: string) => {
      said.push(text);
    });
  const [code] = (await once(child, "close")) as [number | null];
  return {
    code,
    said: said.join(""),
    touched: existsSync(log) ? readFileSync(log, "utf8") : "",
  };
}

const reachEmulator = (serial: string): string =>
  `(await import("./scripts/adb.ts")).adb("${serial}", ["shell", "true"])`;
const reachSimulator = (udid: string): string =>
  `(await import("./scripts/simctl.ts")).simctl(["launch", "${udid}", "app"])`;

const starts: Array<[string, Platform, Array<string>, string]> = [
  ...Object.entries(SUITES).flatMap(
    ([name, { script, args = [], platforms }]) =>
      platforms.map((platform): [string, Platform, Array<string>, string] => [
        `the ${name} suite's script`,
        platform,
        [script, ...args],
        root,
      ]),
  ),
  [
    "build-dev-android.ts",
    "android",
    ["scripts/build-dev-android.ts", "--device", "sn-android"],
    root,
  ],
  ["nativium dev", "ios", [cli, "dev", "ios"], path.join(root, "apps/counter")],
  [
    "nativium dev",
    "android",
    [cli, "dev", "android", "--on", "sn-android"],
    path.join(root, "apps/counter"),
  ],
];

describe.skipIf(process.platform === "win32")(
  "a device another job holds",
  () => {
    it.concurrent.each(starts)(
      "is refused to %s on %s, and never touched",
      { timeout: 90_000 },
      async (_name, platform, args, cwd) => {
        for (const env of [{}, OTHER_JOB]) {
          const { code, said, touched } = await start(
            args,
            { ...NAMES[platform], ...env },
            cwd,
          );
          expect(said).toContain("this process holds no lease for it");
          expect(code).not.toBe(0);
          expect(touched).toBe("");
        }
      },
    );

    type Attempt = {
      devices?: string;
      job?: string;
      reach: string;
      units?: Record<string, string>;
    };

    async function reached({
      devices = "",
      job = "7",
      reach,
      units,
    }: Attempt): Promise<{ said: string; touched: string }> {
      const from = mkdtempSync(path.join(scratch, "home-"));
      cpSync(home, from, { recursive: true });
      if (units != null) {
        const folder = path.join(from, ".config/nativium");
        for (const name of ["sn-android", "sn-android-2"])
          rmSync(path.join(folder, `emu-${name}.env`));
        for (const [file, text] of Object.entries(units))
          writeFileSync(path.join(folder, file), text);
      }
      return start(
        [
          "--input-type=module",
          "-e",
          `try { ${reach}; } catch (error) { console.log(error.message); }`,
        ],
        {
          HOME: from,
          SN_PHONE: PHONE,
          NATIVIUM_SCHEDULER_JOB: job,
          NATIVIUM_SCHEDULER_DEVICES: devices,
        },
      );
    }

    it.concurrent.each<[string, Attempt, string]>([
      [
        "the emulator it holds",
        { devices: "sn-android", reach: reachEmulator("emulator-5584") },
        "adb -s emulator-5584 shell true",
      ],
      [
        "the second emulator, whose AVD is the first one's",
        { devices: "sn-android-2", reach: reachEmulator("emulator-5582") },
        "adb -s emulator-5582 shell true",
      ],
      [
        "its own clone",
        { devices: "sn-ios", reach: reachSimulator(UDID) },
        `xcrun simctl launch ${UDID} app`,
      ],
    ])("lets a job drive %s", async (_name, attempt, expected) => {
      const { said, touched } = await reached(attempt);
      expect(said).not.toContain("lease");
      expect(touched).toContain(expected);
    });

    it.concurrent.each<[string, Attempt, string]>([
      [
        "the second emulator to the first one's holder, though they run one AVD",
        { devices: "sn-android", reach: reachEmulator("emulator-5582") },
        "sn-android-2 (emulator-5582) is shared",
      ],
      [
        "the first emulator to the second one's holder",
        { devices: "sn-android-2", reach: reachEmulator("emulator-5584") },
        "sn-android (emulator-5584) is shared",
      ],
      [
        "an emulator no file names",
        {
          devices: "sn-android",
          reach: reachEmulator("emulator-5584"),
          units: {},
        },
        "emulator-5584 may be a shared emulator, and nothing in ~/.config/nativium says which",
      ],
      [
        "a port two files name",
        {
          devices: "sn-android",
          reach: reachEmulator("emulator-5584"),
          units: {
            "emu-sn-android.env": "PORT=5584\n",
            "emu-sn-android-2.env": "PORT=5584\n",
          },
        },
        "names emulator-5584 ambiguously (sn-android-2 is emulator-5584, sn-android is emulator-5584)",
      ],
      [
        "a name two files give different ports",
        {
          devices: "sn-android",
          reach: reachEmulator("emulator-5584"),
          units: {
            "emu-sn-android.env": "PORT=5584\n",
            "emulators.json": JSON.stringify({ ports: { "sn-android": 5582 } }),
          },
        },
        "names emulator-5584 ambiguously (sn-android is emulator-5582, sn-android is emulator-5584)",
      ],
      [
        "another job's clone",
        { devices: "sn-ios", job: "8", reach: reachSimulator(UDID) },
        "sn-run-1-job-7",
      ],
      [
        "the golden simulator, even to a holder of its name",
        { devices: "sn-ios", reach: reachSimulator(GOLDEN) },
        `sn-ios (${GOLDEN}) is shared`,
      ],
      [
        "the golden simulator by an id in lowercase",
        { devices: "sn-ios", reach: reachSimulator(GOLDEN.toLowerCase()) },
        `sn-ios (${GOLDEN.toLowerCase()}) is shared`,
      ],
      [
        "an emulator by the last of two ports its file gives, as systemd reads it",
        {
          devices: "sn-android",
          reach: reachEmulator("emulator-5582"),
          units: { "emu-sn-android-2.env": "PORT=5580\nPORT=5582\n" },
        },
        "sn-android-2 (emulator-5582) is shared",
      ],
      [
        "a simulator simctl doesn't list",
        { devices: "sn-ios", reach: reachSimulator(UNKNOWN) },
        `no simulator here has the id ${UNKNOWN}`,
      ],
      [
        "a shared Android phone",
        {
          devices: "sn-android",
          reach: `(await import("./scripts/adb.ts")).phone("${PHONE}")`,
        },
        `sn-pixel-6a (${PHONE}) is shared`,
      ],
      [
        "a shared iPhone",
        {
          devices: "sn-ios",
          reach: `(await import("./scripts/simctl.ts")).leased("${IPHONE}")`,
        },
        `sn-iphone-11 (${IPHONE}) is shared`,
      ],
    ])("refuses %s, untouched", async (_name, attempt, expected) => {
      const { said, touched } = await reached(attempt);
      expect(said).toContain(expected);
      expect(touched).toBe("");
    });
  },
);
