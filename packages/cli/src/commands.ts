import { OPERATIONS } from "@nativium/core/internal/dev";
import {
  FLAGS as CREATE_FLAGS,
  OPTIONS as CREATE_OPTIONS,
} from "create-nativium";

export const OPTIONS = {
  ...CREATE_OPTIONS,
  simulator: { type: "boolean", default: false },
  driver: { type: "boolean", default: false },
  team: { type: "string" },
  "debug-key": { type: "boolean", default: false },
  "build-number": { type: "string" },
  lan: { type: "boolean", default: false },
  key: { type: "string" },
  issuer: { type: "string" },
  mode: { type: "string" },
  on: { type: "string", multiple: true },
  out: { type: "string" },
  port: { type: "string" },
  sequence: { type: "string" },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const;

type Flag = keyof typeof OPTIONS;

export const FLAGS: Record<Flag, { value?: string; summary: string }> = {
  ...CREATE_FLAGS,
  simulator: { summary: "Builds for the iOS simulator instead of a device." },
  driver: {
    summary:
      "Includes the driver so that `nativium drive` can test the release app. While `nativium dev` runs, launch the app with `-nativiumServer <url>` on iOS or `--es nativiumServer <url>` on Android. The URL is the dev server's address followed by `?token=` and the contents of `.nativium/private/token`.",
  },
  team: {
    value: "<id>",
    summary:
      "Signs the iOS build with this Apple development team and exports an `.ipa` for App Store Connect. Without it, a device build is an unsigned `.app`. In `dev`, it signs the dev app for the iPhone you name with `--on`. Without it, `dev` takes `DEVELOPMENT_TEAM` from `native.ios.settings`, or else the only team with an Apple Development certificate in your keychain.",
  },
  "debug-key": {
    summary:
      "Signs the Android build with this computer's debug key, so you can try the release app before you have your own key. Google Play rejects such a build. Without the flag, the build needs the key that the `nativiumKeystore` Gradle property names.",
  },
  "build-number": {
    value: "<number>",
    summary:
      "Gives the app this build number (`versionCode` on Android, `CFBundleVersion` on iOS) instead of `app.buildNumber` or the number derived from the version. Use it in CI, where each upload needs a higher number than the last.",
  },
  lan: {
    summary:
      "Serves the app on the local network and prints a QR code. When you scan the code with the camera of a phone that has the dev app, the dev app connects to this dev server over Wi-Fi instead of a cable.",
  },
  key: {
    value: "<file>",
    summary:
      "`update` signs the update with the ECDSA P-256 private key in this PEM file, whose public key must be in `updates.publicKeys`. `submit ios` takes the App Store Connect API key file (`AuthKey_<key ID>.p8`). For Google Play, `submit android` takes the JSON key of a Google Cloud service account, which needs access to the app in Play Console.",
  },
  issuer: {
    value: "<id>",
    summary:
      "The issuer ID of your App Store Connect API keys (shown above the list of keys in App Store Connect).",
  },
  mode: {
    value: "<mode>",
    summary:
      "Builds the app in this Vite mode instead of `production`, which picks the `.env.[mode]` file and what a config function sees as `mode` (with Nuxt, it sets the environment name).",
  },
  on: {
    value: "<device>",
    summary:
      "Picks one device by its simulator name or UDID, its emulator AVD name or `adb` serial, or, for a phone, its name, UDID, model, or `adb` serial. `dev` launches the dev app on that device, while `drive` and `verify` run against it. Repeat it in `dev` to pick one device per platform, or in `verify` to check several. `drive` and `verify` also accept a platform (`ios`, `android`, `web`, or `headless`) in place of a device.",
  },
  out: {
    value: "<file>",
    summary:
      "Writes the screenshot to this file, which defaults to `screenshot.png`.",
  },
  port: {
    value: "<port>",
    summary:
      "Uses the dev server on this port instead of the one recorded in `.nativium/dev.json`.",
  },
  sequence: {
    value: "<number>",
    summary:
      "Numbers the app's bundle or the update with this instead of the time of the build in Unix seconds. An app installs only updates with a higher number than what it has, so use it when the build says that this computer's clock or the last published update is ahead.",
  },
  json: { summary: "Prints the result as JSON, for scripts and agents." },
  help: { summary: "Prints this help." },
};

export const COMMANDS: Record<
  string,
  { args: string; flags: Array<Flag>; summary: string }
> = {
  dev: {
    args: "[platforms...]",
    flags: ["on", "port", "team", "lan"],
    summary:
      "Starts the Vite dev server for the app in the current directory and connects a device on each platform you name (`ios`, `android`, `web`, or `headless`). For `ios` and `android`, it launches the dev app on the running simulator or emulator. To install and launch the dev app on a phone, name the phone with `--on`: an iPhone paired with Xcode over USB or Wi-Fi, or an Android phone that `adb devices` lists. With `--port`, the server listens on that port. If another process already listens there, `dev` names that process and exits instead of picking another port. When the process that started `dev` exits, the dev server stops too.",
  },
  smoke: {
    args: "[platforms...]",
    flags: ["on", "port", "team", "lan"],
    summary:
      "Starts the dev server for the app in the current directory, waits until every device you name has loaded the app, runs the checks of `nativium verify` on each one, and then stops. If the app doesn't load, logs an error, or fails a check, it exits with an error. If you name neither a platform nor `--on`, it checks the app on the headless host.",
  },
  devices: {
    args: "",
    flags: ["port"],
    summary: "Lists the devices connected to the running dev server.",
  },
  doctor: {
    args: "[ios] [android]",
    flags: ["json"],
    summary:
      "Checks that this computer can build and run Nativium apps: Node.js, Xcode, the iOS simulator runtime, a JDK, the Android SDK and NDK, adb, and running devices. For each problem, it prints the fix and exits with an error if a check fails. Name `ios` or `android` to check one platform.",
  },
  ps: {
    args: "",
    flags: ["json"],
    summary:
      "Lists the dev servers running for the app in the current directory. For each server it shows the URL, the process ID, and the start time, along with the devices connected to it.",
  },
  events: {
    args: "",
    flags: ["json", "port"],
    summary:
      "Prints what happens on the running dev server until it stops: devices connecting and disconnecting, console output and errors with source-mapped stacks, and hot updates. With `--json`, it prints one JSON object per line.",
  },
  drive: {
    args: "<op> [args...]",
    flags: ["on", "out", "port"],
    summary:
      "Runs one driver operation on a connected device and prints the result.",
  },
  build: {
    args: "<ios|android>",
    flags: [
      "simulator",
      "team",
      "debug-key",
      "build-number",
      "driver",
      "mode",
      "sequence",
    ],
    summary:
      "Builds a release app from the app in the current directory, with its code compiled to Hermes bytecode: an `.app` or `.ipa` in `dist/ios`, or an `.apk` and an `.aab` in `dist/android`.",
  },
  update: {
    args: "[ios|android]",
    flags: ["key", "mode", "sequence"],
    summary:
      "Builds an over-the-air update from the app in the current directory, signed with the key you pass, and writes it to `dist/update`, which you upload to the URL in `updates.url`. It builds for iOS and Android, or only for the one you name. It asks that server for each platform's last published update and the time, and stops if the new update's number is too low or more than a day ahead. An app refuses an update that needs native code it doesn't have.",
  },
  submit: {
    args: "<ios|android> [file]",
    flags: ["key", "issuer"],
    summary:
      "Uploads a release build to the store: the signed `.ipa` in `dist/ios/device` to App Store Connect, where it shows in TestFlight once Apple processes it, or the `.aab` in `dist/android` to the internal testing track of Google Play. Name a file to upload another build.",
  },
  create: {
    args: "<directory>",
    flags: ["template", "tailwind", "preflight", "ui"],
    summary:
      "Creates a new app in the directory, which must be empty or missing. `nativium create module <directory>` creates a package with a native module instead (a spec, Swift, Kotlin, and web versions of the module, a fake, and a test). `pnpm create nativium` runs the same command.",
  },
  symbolicate: {
    args: "[file]",
    flags: [],
    summary:
      "Maps a stack trace from a release app back to your source files and prints it. It reads the stack from the file or from standard input and maps it with the source maps that `nativium build` wrote to `dist/native`.",
  },
  verify: {
    args: "",
    flags: ["on", "port"],
    summary:
      "Checks every connected device in light mode, dark mode, and at the largest text size, and exits with an error if it finds problems.",
  },
};

function flagUsage(flag: Flag): string {
  const { value } = FLAGS[flag];
  return value == null ? `[--${flag}]` : `[--${flag} ${value}]`;
}

export function usage(): string {
  const lines = ["Usage:"];
  for (const [name, command] of Object.entries(COMMANDS))
    lines.push(
      `  ${["nativium", name, command.args, ...command.flags.map((flag) => flagUsage(flag))].filter((part) => part !== "").join(" ")}`,
      `      ${command.summary}`,
    );
  lines.push("", "Options:");
  for (const [flag, { value, summary }] of Object.entries(FLAGS))
    lines.push(
      `  --${flag}${value == null ? "" : ` ${value}`}`,
      `      ${summary}`,
    );
  lines.push("", "Driver operations:");
  for (const [name, operation] of Object.entries(OPERATIONS))
    lines.push(
      `  ${[name, operation.args].filter((part) => part !== "").join(" ")}`,
      `      ${operation.summary}`,
    );
  return lines.join("\n");
}
