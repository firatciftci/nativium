import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { adb } from "./adb.ts";
import { simctl } from "./simctl.ts";

type Phases = Map<string, number>;

const root = path.resolve(import.meta.dirname, "..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    device: { type: "string" },
    launches: { type: "string", default: "9" },
    app: { type: "string" },
  },
});
const [platform] = positionals;
if (platform !== "ios" && platform !== "android")
  throw new Error(
    "usage: node scripts/cold-start.ts <ios|android> --device=<name> [--launches=9], from the app's folder",
  );
const launches = Number(values.launches);

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function node(args: Array<string>): void {
  execFileSync(process.execPath, args, { stdio: "inherit" });
}

function built(folder: string, extension: string): string {
  const name = readdirSync(folder).find((entry) => entry.endsWith(extension));
  if (name == null) throw new Error(`no ${extension} in ${folder}`);
  return path.join(folder, name);
}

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

function launchAndroid(serial: string, apk: string): () => string {
  adb(serial, ["install", "-r", apk]);
  const gradle = readFileSync(
    path.resolve(".nativium/android/app/build.gradle.kts"),
    "utf8",
  );
  const name = /applicationId = "([^"]+)"/.exec(gradle)?.[1];
  if (name == null)
    throw new Error("the Android project names no applicationId");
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
    adb(serial, ["logcat", "-c"]);
    const started = adb(serial, [
      "shell",
      "am",
      "start",
      "-W",
      "-n",
      component ?? "",
    ]);
    sleep(4000);
    return `${started}\n${adb(serial, ["logcat", "-d", "-s", "Nativium:I"])}`;
  };
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function median(numbers: Array<number>): number {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function describe(phases: Phases): string {
  return [...phases].map(([name, value]) => `${name} ${value} ms`).join(", ");
}

function measure(app: string): void {
  const udid = process.env.SN_SIMULATOR_UDID;
  const serial = process.env.ANDROID_SERIAL;
  const launch =
    platform === "ios"
      ? launchIos(udid ?? "", app)
      : launchAndroid(serial ?? "", app);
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
  const [first] = results;
  if (first == null) throw new Error("no launch logged a first frame");
  const medians: Phases = new Map();
  for (const name of first.keys()) {
    const numbers: Array<number> = [];
    for (const result of results) {
      const value = result.get(name);
      if (value != null) numbers.push(value);
    }
    medians.set(name, median(numbers));
  }
  print(`median of ${results.length}: ${describe(medians)}`);
}

if (values.app != null) measure(values.app);
else {
  if (values.device == null)
    throw new Error("name the simulator or emulator with --device=<name>");
  const cli = path.join(root, "packages/cli/src/cli.ts");
  const heavy = path.join(root, "scripts/heavy.ts");
  node([
    heavy,
    "--mem=4000",
    process.execPath,
    cli,
    "build",
    platform,
    ...(platform === "ios" ? ["--simulator"] : []),
  ]);
  const app =
    platform === "ios"
      ? built(path.resolve("dist/ios/simulator"), ".app")
      : built(path.resolve("dist/android"), ".apk");
  node([
    heavy,
    `--device=${values.device}`,
    process.execPath,
    import.meta.filename,
    platform,
    `--launches=${launches}`,
    `--app=${app}`,
  ]);
}
