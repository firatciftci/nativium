import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { adb, install, phone, uninstall } from "./adb.ts";
import {
  applicationId,
  buildApp,
  enterApp,
  medians,
  runOnDevice,
  sleep,
} from "./device-perf.ts";
import { simctl } from "./simctl.ts";

type Phases = Map<string, number>;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    device: { type: "string" },
    serial: { type: "string" },
    launches: { type: "string", default: "9" },
    here: { type: "boolean", default: false },
    folder: { type: "string" },
  },
});
const [platform] = positionals;
if (platform !== "ios" && platform !== "android")
  throw new Error(
    "usage: node scripts/cold-start.ts <ios|android> --device=<name> | android --serial=<phone> [--launches=9], from the app's folder",
  );
const launches = Number(values.launches);

function parse(text: string): Phases | null {
  const frame = /first frame (\d+) ms, script (-?\d+) to (-?\d+) ms/.exec(text);
  if (frame == null) return null;
  const [first, start, end] = frame.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const phases: Phases = new Map([
    ["launch to script", start],
    ["script", end - start],
    ["script to first frame", first - end],
    ["first frame", first],
  ]);
  const total = /TotalTime:\s*(\d+)/.exec(text);
  if (total != null) phases.set("am TotalTime", Number(total[1]));
  return phases;
}

function launchIos(udid: string, app: string): () => string {
  const id = execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleIdentifier", path.join(app, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
  simctl(["install", udid, app], 300);
  return () => {
    try {
      simctl(["terminate", udid, id], 30);
    } catch {}
    sleep(1500);
    simctl(["launch", udid, id], 60);
    sleep(4000);
    return simctl(
      [
        "spawn",
        udid,
        "log",
        "show",
        "--last",
        "7s",
        "--style",
        "compact",
        "--predicate",
        'subsystem == "dev.nativium"',
      ],
      120,
    );
  };
}

async function launchAndroid(
  serial: string,
  apk: string,
): Promise<() => string> {
  const name = applicationId();
  await install(serial, apk);
  const component = adb(serial, [
    "shell",
    "cmd",
    "package",
    "resolve-activity",
    "--brief",
    name,
  ])
    .trim()
    .split("\n")
    .at(-1);
  return () => {
    adb(serial, ["shell", "am", "force-stop", name]);
    sleep(1500);
    const since = adb(serial, ["shell", "date", "+%s"]).trim();
    const started = adb(serial, [
      "shell",
      "am",
      "start",
      "-W",
      "-n",
      component ?? "",
    ]);
    sleep(4000);
    return `${started}\n${adb(serial, ["logcat", "-d", "-T", `${since}.000`, "-s", "Nativium:I"])}`;
  };
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function describe(phases: Phases): string {
  return [...phases].map(([name, value]) => `${name} ${value} ms`).join(", ");
}

async function measure(app: string, serial: string): Promise<void> {
  const launch =
    platform === "ios"
      ? launchIos(process.env.SN_SIMULATOR_UDID ?? "", app)
      : await launchAndroid(serial, app);
  try {
    report(launch);
  } finally {
    if (platform === "android") uninstall(serial, applicationId());
  }
}

function report(launch: () => string): void {
  launch();
  const results: Array<Phases> = [];
  for (let round = 1; round <= launches; round++) {
    const result = parse(launch());
    if (result == null) {
      print(`launch ${round}: no first frame logged`);
      continue;
    }
    results.push(result);
    print(`launch ${round}: ${describe(result)}`);
  }
  if (results.length === 0) throw new Error("no launch logged a first frame");
  print(`median of ${results.length}: ${describe(medians(results))}`);
}

enterApp(values.folder);
if (values.here)
  await measure(buildApp(platform), process.env.ANDROID_SERIAL ?? "");
else if (platform === "android" && values.serial != null)
  await measure(buildApp(platform), phone(values.serial));
else if (values.device == null)
  throw new Error("name the simulator or emulator with --device=<name>");
else
  runOnDevice(values.device, import.meta.filename, [
    platform,
    `--launches=${launches}`,
  ]);
