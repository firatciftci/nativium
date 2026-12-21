import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { runXcode } from "../../packages/cli/src/hosts.ts";
import { adb, devices, emulator as guard } from "../../scripts/adb.ts";
import { leased } from "../../scripts/simctl.ts";

const HERE = import.meta.dirname;
const CLI = path.join(HERE, "../../packages/cli/src/cli.ts");
const ID = "dev.nativium.check";
const TEAM = "55PN4MC8Q6";
const PLAY = path.join(homedir(), ".nativium", "play");
const ASC = path.join(homedir(), ".nativium", "asc");
const KEYSTORE = path.join(PLAY, "upload.jks");

function run(
  command: string,
  args: Array<string>,
  env: Record<string, string> = {},
): string {
  const result = spawnSync(command, args, {
    cwd: HERE,
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
  if (result.status !== 0)
    throw new Error(
      `${command} ${args[0] ?? ""} failed:\n${result.stdout.split("\n").slice(-40).join("\n")}`,
    );
  return result.stdout;
}

function iphone(): string {
  const out = path.join(
    mkdtempSync(path.join(tmpdir(), "store-check-")),
    "devices.json",
  );
  run("xcrun", ["devicectl", "list", "devices", "--json-output", out]);
  const listed = JSON.parse(readFileSync(out, "utf8")) as {
    result: {
      devices: Array<{
        hardwareProperties: { reality: string; udid: string; platform: string };
        connectionProperties: { pairingState: string };
      }>;
    };
  };
  const phones = listed.result.devices.filter(
    (device) =>
      device.hardwareProperties.reality === "physical" &&
      device.hardwareProperties.platform === "iOS" &&
      device.connectionProperties.pairingState === "paired",
  );
  const [phone] = phones;
  if (phone == null || phones.length > 1)
    throw new Error(`expected one paired iPhone, found ${phones.length}`);
  return phone.hardwareProperties.udid;
}

function ios(): void {
  const udid = leased(iphone());
  run("node", [CLI, "build", "ios"]);
  const project = path.join(HERE, ".nativium/ios");
  const name = readdirSync(project).find((file) => file.endsWith(".xcodeproj"));
  if (name == null) throw new Error("the iOS project is missing");
  const product = name.slice(0, -".xcodeproj".length);
  runXcode(
    [
      "-project",
      path.join(project, name),
      "-scheme",
      product,
      "-configuration",
      "Release",
      "-derivedDataPath",
      path.join(project, "signed"),
      "-destination",
      "generic/platform=iOS",
      "-allowProvisioningUpdates",
      `DEVELOPMENT_TEAM=${TEAM}`,
      "CODE_SIGN_STYLE=Automatic",
      "-quiet",
      "build",
    ],
    HERE,
  );
  const app = path.join(
    project,
    "signed/Build/Products/Release-iphoneos",
    `${product}.app`,
  );
  run("xcrun", [
    "devicectl",
    "device",
    "install",
    "app",
    "--device",
    udid,
    app,
  ]);
  run("xcrun", [
    "devicectl",
    "device",
    "process",
    "launch",
    "--device",
    udid,
    "--terminate-existing",
    ID,
  ]);
  process.stdout.write(
    `On the iPhone, sign in to a sandbox account under Settings > Developer > Sandbox Apple Account if you haven't. Then tap "Run the purchase check" in Nativium Check and confirm each purchase sheet. Send the coordinator the list of each step and its result that the app shows. To check Sign in with Apple, tap "Run the Sign in with Apple check", sign in with your Apple Account, and send the coordinator the lines that the app shows.\n`,
  );
}

function buildAndroid(): void {
  const password = run("security", [
    "find-generic-password",
    "-s",
    "nativium-play-upload",
    "-w",
  ]).trim();
  run("node", [CLI, "build", "android"], {
    ORG_GRADLE_PROJECT_nativiumKeystore: KEYSTORE,
    ORG_GRADLE_PROJECT_nativiumKeystorePassword: password,
    ORG_GRADLE_PROJECT_nativiumKeyAlias: "upload",
    ORG_GRADLE_PROJECT_nativiumKeyPassword: password,
  });
}

function submit(platform: "ios" | "android"): void {
  if (platform === "android") {
    buildAndroid();
    process.stdout.write(
      run("node", [
        CLI,
        "submit",
        "android",
        "--key",
        path.join(PLAY, "service-account.json"),
      ]),
    );
    return;
  }
  const key = readdirSync(ASC).find((file) => /^AuthKey_\w+\.p8$/.test(file));
  if (key == null) throw new Error(`no AuthKey_<key ID>.p8 in ${ASC}`);
  run("node", [CLI, "build", "ios", "--team", TEAM]);
  process.stdout.write(
    run("node", [
      CLI,
      "submit",
      "ios",
      "--key",
      path.join(ASC, key),
      "--issuer",
      readFileSync(path.join(ASC, "issuer"), "utf8").trim(),
    ]),
  );
}

function android(): void {
  buildAndroid();
  const dist = path.join(HERE, "dist/android");
  const files = readdirSync(dist);
  const bundle = files.find((file) => file.endsWith(".aab"));
  const apk = files.find((file) => file.endsWith(".apk"));
  if (bundle == null || apk == null)
    throw new Error("the Android build made no .aab or .apk");
  process.stdout.write(
    `Upload this bundle to the internal testing track in the Play Console:\n${path.join(dist, bundle)}\n`,
  );
  if (process.argv.includes("--bundle")) return;
  const chosen = process.env.ANDROID_SERIAL;
  const phones = devices().filter((serial) => !serial.startsWith("emulator-"));
  const serial = chosen ?? phones[0];
  if (serial == null || (chosen == null && phones.length > 1))
    throw new Error(
      "Connect one Android phone over USB with USB debugging on, or set ANDROID_SERIAL.",
    );
  guard(serial);
  adb(serial, ["install", "-r", path.join(dist, apk)]);
  adb(serial, [
    "shell",
    "monkey",
    "-p",
    ID,
    "-c",
    "android.intent.category.LAUNCHER",
    "1",
  ]);
  process.stdout.write(
    `On the Pixel, use the license tester account that opted in to internal testing. Then tap "Run the purchase check" in Nativium Check and confirm each purchase sheet. Send the coordinator the list of each step and its result that the app shows. To check Sign in with Apple, tap "Run the Sign in with Apple check", sign in with your Apple Account, and send the coordinator the lines that the app shows.\n`,
  );
}

const platform = process.argv[2];
if (platform !== "ios" && platform !== "android")
  throw new Error("usage: pnpm store:check ios|android [--bundle|--submit]");
if (process.argv.includes("--submit")) submit(platform);
else if (platform === "ios") ios();
else android();
