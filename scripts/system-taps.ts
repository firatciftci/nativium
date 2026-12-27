import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { runXcode, xcodeCache } from "#cli/hosts";
import { leased, simctl } from "./simctl.ts";

export type Step =
  | { op: "tap"; app: string; label: string; wait?: number }
  | { op: "alert"; button?: string; optional?: boolean; wait?: number }
  | { op: "home" }
  | { op: "quit"; app: string }
  | { op: "icon"; name: string }
  | { op: "notification"; title: string }
  | { op: "top"; title: string; among: Array<string>; wait?: number }
  | { op: "wait"; wait: number };

export type Target = { udid: string; team: string | null };

const root = path.resolve(import.meta.dirname, "..");
const tool = path.join(root, "tools/system-taps");
const HOST = "dev.nativium.systemtaps";
const RUNNER = `${HOST}.steps.xctrunner`;
const built = new Map<string, string>();

function signing(team: string | null): Array<string> {
  if (team == null) return ["CODE_SIGN_IDENTITY=-", "CODE_SIGN_STYLE=Manual"];
  const keychain = process.env.NATIVIUM_SIGNING_KEYCHAIN;
  return [
    "-allowProvisioningUpdates",
    "-allowProvisioningDeviceRegistration",
    `DEVELOPMENT_TEAM=${team}`,
    "CODE_SIGN_STYLE=Automatic",
    "CODE_SIGN_IDENTITY=Apple Development",
    ...(keychain == null
      ? []
      : [`OTHER_CODE_SIGN_FLAGS=--keychain=${keychain}`]),
  ];
}

function xctestrun({ udid, team }: Target): string {
  const kind = team == null ? "simulator" : "phone";
  const known = built.get(kind);
  if (known != null) return known;
  const derived = path.join(tool, "build", kind);
  runXcode(
    [
      "-project",
      path.join(tool, "SystemTaps.xcodeproj"),
      "-scheme",
      "Steps",
      "-destination",
      team == null ? "generic/platform=iOS Simulator" : `id=${udid}`,
      "-derivedDataPath",
      derived,
      "-quiet",
      ...signing(team),
      ...xcodeCache([root]),
      "build-for-testing",
    ],
    root,
  );
  const products = path.join(derived, "Build/Products");
  const file = readdirSync(products).find((name) =>
    name.endsWith(".xctestrun"),
  );
  if (file == null) throw new Error("the system taps runner didn't build");
  const found = path.join(products, file);
  const plan = JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", found], {
      encoding: "utf8",
    }),
  ) as unknown;
  writeFileSync(
    found,
    JSON.stringify(plan, (key, value: unknown) =>
      key === "DSTROOTPath" ? undefined : value,
    ),
  );
  execFileSync("plutil", ["-convert", "xml1", found]);
  built.set(kind, found);
  return found;
}

const STEPS_TIMEOUT = 300_000;

export function systemTaps(target: Target, steps: Array<Step>): void {
  const { status, signal, stdout, stderr } = spawnSync(
    "xcodebuild",
    [
      "test-without-building",
      "-xctestrun",
      xctestrun(target),
      "-derivedDataPath",
      path.join(tool, "build", target.team == null ? "simulator" : "phone"),
      "-destination",
      `id=${leased(target.udid)}`,
      "-only-testing:Steps/StepsTests/testSteps",
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: STEPS_TIMEOUT,
      env: {
        ...process.env,
        TEST_RUNNER_NATIVIUM_STEPS: JSON.stringify(steps),
      },
    },
  );
  if (status === 0) return;
  if (signal != null)
    throw new Error(
      `system taps failed: xcodebuild didn't finish within ${STEPS_TIMEOUT / 60_000} minutes`,
    );
  const failures = `${stdout}\n${stderr}`
    .split("\n")
    .filter((line) => / failed - | error: /.test(line))
    .map((line) => line.replace(/^.* failed - /, ""));
  throw new Error(
    `system taps failed: ${failures.length > 0 ? [...new Set(failures)].join("; ") : `xcodebuild exited with ${status}`}`,
  );
}

export function removeSystemTaps({ udid, team }: Target): void {
  for (const id of [RUNNER, HOST]) {
    if (team == null) {
      try {
        simctl(["uninstall", udid, id]);
      } catch {}
      continue;
    }
    spawnSync(
      "xcrun",
      ["devicectl", "device", "uninstall", "app", "--device", udid, id],
      { stdio: "ignore" },
    );
  }
}

if (import.meta.main) {
  const [udid = "", steps = "[]", team] = process.argv.slice(2);
  const target = { udid, team: team ?? null };
  try {
    systemTaps(target, JSON.parse(steps) as Array<Step>);
  } finally {
    removeSystemTaps(target);
  }
}
