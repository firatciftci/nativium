import type { PushSubscriptionJSON } from "@nativium/push";
import { sendNotification, WebPushError } from "@nativium/push";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Step } from "../../scripts/system-taps.ts";
import { runXcode } from "../../packages/cli/src/hosts.ts";
import {
  adbPath,
  devices,
  emulator as guard,
  adb as guardedAdb,
} from "../../scripts/adb.ts";
import { systemTaps } from "../../scripts/system-taps.ts";
import { FOLDER, ID, ORIGIN, pushFile, TEAM } from "./kit.ts";

const HERE = import.meta.dirname;
const CLI = path.join(HERE, "../../packages/cli/src/cli.ts");
const GROUP = `group.${ID}`;
const BUDGET = 20 * 1_048_576;
const SDK =
  process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");

type Status = {
  permission: string;
  subscription: PushSubscriptionJSON | null;
  subscribeError?: string;
  notifications: Array<{ title: string; tag: string; hasImage: boolean }>;
  events: Array<Array<unknown>>;
  passkey: {
    created?: string;
    signedIn?: boolean;
    autofilled?: boolean;
    error?: string;
  };
};

type Message = { title: string; body: string; tag: string; image?: string };

const results: Array<[string, boolean, string]> = [];
const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    unattended: { type: "boolean", default: false },
    device: { type: "string" },
  },
});

function report(step: string, isOk: boolean, detail = ""): void {
  results.push([step, isOk, detail]);
  process.stdout.write(
    `${isOk ? "ok  " : "FAIL"} ${step}${detail === "" ? "" : `: ${detail}`}\n`,
  );
}

function run(
  command: string,
  args: Array<string>,
  options: { cwd?: string; isQuiet?: boolean } = {},
): string {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? HERE,
    encoding: "utf8",
    stdio: options.isQuiet === true ? "pipe" : ["inherit", "pipe", "inherit"],
    env: { ...process.env, ANDROID_HOME: SDK },
  });
  if (result.status !== 0) {
    const streams: Array<string | null> = [result.stderr, result.stdout];
    const output = streams
      .filter((text) => text != null)
      .join("\n")
      .trim();
    throw new Error(
      `${command} ${args[0] ?? ""} failed:\n${output.split("\n").slice(-40).join("\n")}`,
    );
  }
  return result.stdout;
}

async function ask(question: string): Promise<string> {
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await lines.question(`\n>>> ${question}\n`);
  lines.close();
  return answer;
}

async function act(
  udid: string,
  question: string,
  steps: Array<Step>,
): Promise<void> {
  if (flags.unattended) systemTaps({ udid, team: TEAM }, steps);
  else await ask(question);
}

function skipPasskeys(reason: string): void {
  process.stdout.write(`skip passkeys: ${reason}\n`);
}

async function until<T>(
  read: () => T | null,
  seconds: number,
): Promise<T | null> {
  for (let elapsed = 0; elapsed < seconds; elapsed += 3) {
    const value = read();
    if (value != null) return value;
    await sleep(3000);
  }
  return null;
}

function apnsKey(): { file: string; keyId: string } {
  const name = readdirSync(FOLDER).find((file) =>
    /^AuthKey_\w+\.p8$/.test(file),
  );
  if (name == null) throw new Error(`no AuthKey_<id>.p8 in ${FOLDER}`);
  return { file: path.join(FOLDER, name), keyId: name.slice(8, -3) };
}

function fcmAccount(): { clientEmail: string; privateKey: string } {
  const name = readdirSync(FOLDER).find(
    (file) => file.endsWith(".json") && file !== "google-services.json",
  );
  if (name == null) throw new Error(`no service account JSON in ${FOLDER}`);
  const account = JSON.parse(readFileSync(path.join(FOLDER, name), "utf8")) as {
    client_email: string;
    private_key: string;
  };
  return { clientEmail: account.client_email, privateKey: account.private_key };
}

async function send(
  subscription: PushSubscriptionJSON,
  message: Message,
  credentials: Parameters<typeof sendNotification>[2],
): Promise<string> {
  try {
    const sent = await sendNotification(subscription, JSON.stringify(message), {
      ...credentials,
      TTL: 600,
      urgency: "high",
    });
    return `status ${sent.statusCode}`;
  } catch (error) {
    if (error instanceof WebPushError)
      throw new Error(
        `the push service answered ${error.statusCode}: ${error.body}`,
      );
    throw error;
  }
}

const MESSAGES = {
  background: {
    title: "Background push",
    body: "The app was in the background.",
    tag: "background",
  },
  stopped: {
    title: "Push after the app quit",
    body: "The app wasn't running.",
    tag: "stopped",
  },
  image: {
    title: "Image push",
    body: "This one has an image.",
    tag: "image",
    image: "/image.png",
  },
} satisfies Record<string, Message>;

function build(platform: "ios" | "android", flags: Array<string> = []): void {
  run("node", [CLI, "build", platform, ...flags]);
}

export function buildIos(isSigned: boolean): string {
  build("ios");
  const project = path.join(HERE, ".nativium/ios");
  const name = readdirSync(project).find((file) => file.endsWith(".xcodeproj"));
  if (name == null) throw new Error("the iOS project is missing");
  const product = name.slice(0, -".xcodeproj".length);
  if (!isSigned) return path.join(HERE, "dist/ios/device", `${product}.app`);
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
  return path.join(
    project,
    "signed/Build/Products/Release-iphoneos",
    `${product}.app`,
  );
}

function iphone(): string {
  const out = path.join(
    mkdtempSync(path.join(tmpdir(), "push-check-")),
    "devices.json",
  );
  run("xcrun", ["devicectl", "list", "devices", "--json-output", out], {
    isQuiet: true,
  });
  const listed = JSON.parse(readFileSync(out, "utf8")) as {
    result: {
      devices: Array<{
        hardwareProperties: { reality: string; udid: string; platform: string };
        connectionProperties: { pairingState: string };
        deviceProperties: { name: string };
      }>;
    };
  };
  const phones = listed.result.devices.filter(
    (device) =>
      device.hardwareProperties.reality === "physical" &&
      device.hardwareProperties.platform === "iOS" &&
      device.connectionProperties.pairingState === "paired",
  );
  if (phones.length !== 1)
    throw new Error(`expected one paired iPhone, found ${phones.length}`);
  const [phone] = phones;
  process.stdout.write(`iPhone: ${phone?.deviceProperties.name ?? ""}\n`);
  return phone?.hardwareProperties.udid ?? "";
}

function phoneCache(udid: string): Map<string, string> {
  const folder = mkdtempSync(path.join(tmpdir(), "push-check-cache-"));
  try {
    run(
      "xcrun",
      [
        "devicectl",
        "device",
        "copy",
        "from",
        "--device",
        udid,
        "--domain-type",
        "appGroupDataContainer",
        "--domain-identifier",
        GROUP,
        "--source",
        "Library/Nativium/Storage",
        "--destination",
        folder,
      ],
      { isQuiet: true },
    );
    const values = new Map<string, string>();
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" });
    for (const file of files) {
      if (!file.endsWith("cache.sqlite")) continue;
      const database = new DatabaseSync(path.join(folder, file), {
        readOnly: true,
      });
      const rows = database
        .prepare("SELECT key, value FROM items")
        .all() as Array<{ key: string; value: string }>;
      for (const row of rows) values.set(row.key, row.value);
      database.close();
    }
    return values;
  } catch {
    return new Map();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function phoneStatus(udid: string): Status | null {
  const text = phoneCache(udid).get("pushcheck:status");
  return text == null ? null : (JSON.parse(text) as Status);
}

async function ios(): Promise<void> {
  const key = apnsKey();
  const apns = {
    apns: {
      keyId: key.keyId,
      teamId: TEAM,
      privateKey: readFileSync(key.file, "utf8"),
    },
  };
  const udid = flags.device ?? iphone();
  const app = buildIos(true);
  const executable = run(
    "plutil",
    ["-extract", "CFBundleExecutable", "raw", path.join(app, "Info.plist")],
    { isQuiet: true },
  ).trim();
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
  await act(
    udid,
    'On the iPhone, tap "Allow notifications" in Push Check, then tap Allow. Press Enter here when you have.',
    [
      { op: "tap", app: ID, label: "Allow notifications" },
      { op: "alert", button: "Allow" },
    ],
  );
  const seen: { status: Status | null } = { status: null };
  const subscribed = await until(() => {
    seen.status = phoneStatus(udid);
    return seen.status?.subscription ?? null;
  }, 120);
  report(
    "subscribe",
    subscribed != null,
    subscribed == null
      ? (seen.status?.subscribeError ??
          (seen.status == null
            ? "no status could be read from the phone"
            : `no subscription arrived (permission ${seen.status.permission})`))
      : `${new URL(subscribed.endpoint).protocol} endpoint`,
  );
  if (subscribed == null) return;

  await act(
    udid,
    "Go to the Home Screen, leaving Push Check in the background. Press Enter here when you have.",
    [{ op: "home" }],
  );
  report(
    "background push sent",
    true,
    await send(subscribed, MESSAGES.background, apns),
  );
  await act(
    udid,
    "Swipe Push Check away in the app switcher so that it quits. Press Enter here when you have.",
    [{ op: "quit", app: ID }],
  );
  report(
    "push after quit sent",
    true,
    await send(subscribed, MESSAGES.stopped, apns),
  );
  await sleep(5000);
  report("image push sent", true, await send(subscribed, MESSAGES.image, apns));
  await sleep(10_000);
  const peak = Number(
    phoneCache(udid).get("nativium:extension-peak-footprint") ?? 0,
  );
  report(
    "extension peak footprint",
    peak > 0 && peak <= BUDGET,
    peak === 0
      ? "the extension recorded nothing"
      : `${(peak / 1_048_576).toFixed(1)} MB, at most 20 MB allowed`,
  );
  await act(
    udid,
    "Three notifications should be on the iPhone, the last one with an image. Open Push Check from its icon (leave the notifications there). Press Enter here when it's open.",
    [{ op: "icon", name: "Push Check" }],
  );
  const shown = await until(() => {
    const status = phoneStatus(udid);
    return status != null && status.notifications.length >= 3 ? status : null;
  }, 30);
  const titles = new Set(shown?.notifications.map((item) => item.title));
  for (const message of Object.values(MESSAGES))
    report(`shown: ${message.title}`, titles.has(message.title));
  report(
    "image attached",
    shown?.notifications.some(
      (item) => item.tag === "image" && item.hasImage,
    ) === true,
  );

  if (flags.unattended)
    skipPasskeys(
      "creating, signing in with, and autofilling a passkey need the owner's Apple account and Face ID",
    );
  else await passkeys(udid);

  await act(
    udid,
    'Tap "Start the sync check", then go to the Home Screen (don\'t quit the app). Press Enter here when you have.',
    [{ op: "tap", app: ID, label: "Start the sync check" }, { op: "home" }],
  );
  await syncCheck(udid, executable);
}

async function passkeys(udid: string): Promise<void> {
  await ask(
    'Tap "Create a passkey" and confirm with Face ID or your passcode. Press Enter here when you have.',
  );
  const created = await until(() => {
    const passkey = phoneStatus(udid)?.passkey;
    return passkey?.created != null || passkey?.error != null ? passkey : null;
  }, 60);
  report("passkey created", created?.created != null, created?.error ?? "");
  await ask(
    'Tap "Sign in with the passkey" and confirm. Press Enter here when you have.',
  );
  const signed = await until(() => {
    const passkey = phoneStatus(udid)?.passkey;
    return passkey?.signedIn != null || passkey?.error != null ? passkey : null;
  }, 60);
  report("passkey sign-in", signed?.signedIn === true, signed?.error ?? "");
  await ask(
    "Tap the Username field, choose the passkey above the keyboard, and confirm. Press Enter here when you have.",
  );
  const filled = await until(() => {
    const passkey = phoneStatus(udid)?.passkey;
    return passkey?.autofilled != null ? passkey : null;
  }, 60);
  report("passkey autofill", filled?.autofilled === true, filled?.error ?? "");
}

async function syncCheck(udid: string, executable: string): Promise<void> {
  process.stdout.write(
    "Waiting 5 minutes for the sync's retry to come due...\n",
  );
  await sleep(310_000);
  const lldb = spawnSync(
    "xcrun",
    [
      "lldb",
      "--batch",
      "-o",
      `device select ${udid}`,
      "-o",
      `device process attach -n ${executable}`,
      "-o",
      "process interrupt",
      "-o",
      'expr -l objc -O -- (void)[[BGTaskScheduler sharedScheduler] _simulateLaunchForTaskWithIdentifier:@"dev.nativium.sync"]',
      "-o",
      "process detach",
    ],
    { encoding: "utf8" },
  );
  report(
    "background task launched through lldb",
    lldb.status === 0,
    lldb.status === 0 ? "" : lldb.stderr.slice(-300),
  );
  await sleep(40_000);
  const events = phoneStatus(udid)?.events ?? [];
  const isRan = events.some(
    (event) =>
      event[0] === "sync" && event[1] === "check" && event[2] === false,
  );
  report("sync ran with the app off screen", isRan);
}

function adb(serial: string, args: Array<string>): string {
  return guardedAdb(serial, args, { stdio: ["ignore", "pipe", "pipe"] });
}

function device(): { serial: string; isPhone: boolean } {
  const chosen = flags.device ?? process.env.ANDROID_SERIAL;
  if (chosen != null)
    return { serial: guard(chosen), isPhone: !chosen.startsWith("emulator-") };
  const phones = devices().filter((serial) => !serial.startsWith("emulator-"));
  const [serial] = phones;
  if (serial == null)
    throw new Error(
      "No Android phone is connected: connect one over USB with USB debugging on, or set ANDROID_SERIAL to use an emulator.",
    );
  if (phones.length > 1)
    throw new Error(
      `${phones.length} Android phones are connected (${phones.join(", ")}): leave only one connected, or set ANDROID_SERIAL to pick one.`,
    );
  return { serial: guard(serial), isPhone: true };
}

const PASSKEY_BUTTONS = [
  "Continue",
  "Create",
  "Sign in",
  "Use passkey",
  "Save",
];

function tapText(serial: string, labels: Array<string>): void {
  const screen = adb(serial, ["exec-out", "uiautomator", "dump", "/dev/tty"]);
  for (const label of labels) {
    const found = new RegExp(
      String.raw`text="${label}"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"`,
    ).exec(screen);
    if (found == null) continue;
    const [, left = 0, top = 0, right = 0, bottom = 0] = found.map(Number);
    adb(serial, [
      "shell",
      "input",
      "tap",
      String((left + right) / 2),
      String((top + bottom) / 2),
    ]);
    break;
  }
}

function androidPasskey(serial: string): Status["passkey"] | null {
  const screen = adb(serial, ["exec-out", "uiautomator", "dump", "/dev/tty"]);
  const found = /text=(["'])passkey (.*?)\1/.exec(screen)?.[2];
  if (found == null) return null;
  const text = found
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
  return JSON.parse(text) as Status["passkey"];
}

async function android(): Promise<void> {
  if (!existsSync(pushFile("google-services.json")))
    throw new Error(`no google-services.json in ${FOLDER}`);
  const fcm = { fcm: fcmAccount() };
  const { serial, isPhone } = device();
  const model = adb(serial, ["shell", "getprop", "ro.product.model"]).trim();
  if (isPhone)
    process.stdout.write(
      `Using ${model} (${serial}). With USB debugging on and the phone unlocked, tap Allow if the phone asks whether to allow USB debugging from this Mac. The app is signed with this Mac's debug key.\n`,
    );
  build("android", ["--driver"]);
  const apk = readdirSync(path.join(HERE, "dist/android")).find((file) =>
    file.endsWith(".apk"),
  );
  if (apk == null) throw new Error("the APK is missing");
  spawnSync(adbPath(), ["-s", serial, "uninstall", ID]);
  adb(serial, ["install", "-r", path.join(HERE, "dist/android", apk)]);
  adb(serial, [
    "shell",
    "pm",
    "grant",
    ID,
    "android.permission.POST_NOTIFICATIONS",
  ]);
  const server = spawn("node", [CLI, "dev"], {
    cwd: HERE,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.setEncoding("utf8");
  server.stdout.on("data", (chunk: string) => {
    log += chunk;
  });
  try {
    const url = await until(
      () => /http:\/\/localhost:\d+\//.exec(log)?.[0] ?? null,
      60,
    );
    if (url == null) throw new Error("the dev server didn't start");
    const port = new URL(url).port;
    adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
    const activity =
      adb(serial, [
        "shell",
        "cmd",
        "package",
        "resolve-activity",
        "--brief",
        ID,
      ])
        .trim()
        .split("\n")
        .at(-1) ?? "";
    adb(serial, [
      "shell",
      "am",
      "start",
      "-S",
      "-n",
      activity,
      "--es",
      "nativiumServer",
      url,
      "--es",
      "nativiumDevice",
      serial,
    ]);
    const drive = (code: string): string =>
      spawnSync("node", [CLI, "drive", "eval", code, "--on", serial], {
        cwd: HERE,
        encoding: "utf8",
      })
        .stdout.trim()
        .split("\n")
        .at(-1) ?? "";
    const isReady = await until(
      () =>
        drive("typeof globalThis.__allow").includes("function") ? true : null,
      120,
    );
    if (isReady == null) throw new Error("the app never became ready");
    drive("globalThis.__allow(), 1");
    const subscribed = await until(() => {
      const text = drive("JSON.stringify(globalThis.__status.subscription)");
      return text.includes("fcm:")
        ? (JSON.parse(JSON.parse(text) as string) as PushSubscriptionJSON)
        : null;
    }, 90);
    report(
      "subscribe",
      subscribed != null,
      subscribed == null
        ? "no FCM subscription"
        : `${new URL(subscribed.endpoint).protocol} endpoint`,
    );
    if (subscribed == null) return;
    const isShown = (title: string): boolean =>
      adb(serial, ["shell", "dumpsys", "notification", "--noredact"]).includes(
        title,
      );
    adb(serial, ["shell", "input", "keyevent", "KEYCODE_HOME"]);
    await sleep(2000);
    report(
      "background push sent",
      true,
      await send(subscribed, MESSAGES.background, fcm),
    );
    report(
      "background push shown",
      (await until(
        () => (isShown(MESSAGES.background.title) ? true : null),
        30,
      )) != null,
    );
    adb(serial, ["shell", "am", "kill", ID]);
    await sleep(2000);
    const isStopped =
      spawnSync(adbPath(), ["-s", serial, "shell", "pidof", ID]).status !== 0;
    report("app process ended", isStopped);
    report(
      "push after quit sent",
      true,
      await send(subscribed, MESSAGES.stopped, fcm),
    );
    report(
      "push after quit shown",
      (await until(
        () => (isShown(MESSAGES.stopped.title) ? true : null),
        45,
      )) != null,
    );
    report(
      "image push sent",
      true,
      await send(subscribed, MESSAGES.image, fcm),
    );
    const hasPicture = await until(() => {
      const text = adb(serial, [
        "shell",
        "dumpsys",
        "notification",
        "--noredact",
      ]);
      return text.includes(MESSAGES.image.title) &&
        text.includes("android.picture")
        ? true
        : null;
    }, 45);
    report("image push shown with its picture", hasPicture != null);
    if (isPhone && flags.unattended) {
      skipPasskeys(
        "creating, signing in with, and autofilling a passkey need the owner's Google account and screen lock",
      );
      return;
    }
    const accounts = adb(serial, ["shell", "dumpsys", "account"]);
    const hasAccount = accounts.includes("type=com.google");
    report(
      "Google account for passkeys",
      hasAccount,
      hasAccount
        ? ""
        : "the device has no Google account, so Credential Manager can't save a passkey",
    );
    if (!hasAccount) return;
    const isLocked = adb(serial, [
      "shell",
      "locksettings",
      "get-disabled",
    ]).includes("false");
    report(
      "screen lock for passkeys",
      isLocked,
      isLocked
        ? ""
        : "the device has no screen lock, which Google Password Manager needs",
    );
    adb(serial, ["shell", "am", "start", "-S", "-n", activity]);
    await sleep(5000);
    const passkey = async (
      button: string,
      field: "created" | "signedIn",
    ): Promise<Status["passkey"] | null> => {
      if (isPhone)
        await ask(
          field === "created"
            ? 'Tap "Create a passkey" and confirm with your fingerprint or screen lock. Press Enter here when you\'re done.'
            : 'Tap "Sign in with the passkey" and confirm. Press Enter here when you\'re done.',
        );
      else tapText(serial, [button]);
      return until(() => {
        if (!isPhone) {
          const screen = adb(serial, [
            "exec-out",
            "uiautomator",
            "dump",
            "/dev/tty",
          ]);
          if (screen.includes("on another device"))
            adb(serial, ["shell", "input", "keyevent", "KEYCODE_BACK"]);
          else tapText(serial, PASSKEY_BUTTONS);
        }
        const state = androidPasskey(serial);
        return state?.[field] != null || state?.error != null ? state : null;
      }, 60);
    };
    const created = await passkey("Create a passkey", "created");
    report(
      "passkey created",
      created?.created != null,
      created?.error ?? (created == null ? "no answer" : ""),
    );
    if (created?.created == null) return;
    const signed = await passkey("Sign in with the passkey", "signedIn");
    report("passkey sign-in", signed?.signedIn === true, signed?.error ?? "");
    if (!isPhone) return;
    await ask(
      "Tap the Username field, choose the passkey in the suggestions, and confirm. Press Enter here when you're done.",
    );
    const filled = await until(() => {
      const state = androidPasskey(serial);
      return state?.autofilled != null ? state : null;
    }, 60);
    report(
      "passkey autofill",
      filled?.autofilled === true,
      filled?.error ?? "",
    );
  } finally {
    server.kill();
  }
}

async function main(): Promise<number> {
  const [platform] = positionals;
  if (platform !== "ios" && platform !== "android") {
    process.stderr.write(
      "usage: pnpm push:check <ios|android> [--device <udid or serial>] [--unattended]\n",
    );
    return 2;
  }
  process.stdout.write(
    `Push Check (${ID}) on ${platform}, credentials from ${FOLDER}, origin ${ORIGIN}\n`,
  );
  try {
    await (platform === "ios" ? ios() : android());
  } catch (error) {
    report(
      "check",
      false,
      error instanceof Error ? error.message : String(error),
    );
  }
  const failed = results.filter(([, isOk]) => !isOk);
  process.stdout.write(
    `\n${results.length - failed.length} passed, ${failed.length} failed\n`,
  );
  return failed.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
