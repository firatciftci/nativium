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

const { values } = parseArgs({
  options: {
    device: { type: "string" },
    serial: { type: "string" },
    rounds: { type: "string", default: "3" },
    seconds: { type: "string", default: "45" },
    swipes: { type: "string", default: "0" },
    here: { type: "boolean", default: false },
    folder: { type: "string" },
  },
});
const rounds = Number(values.rounds);
const seconds = Number(values.seconds);
const swipes = Number(values.swipes);

const ROWS: ReadonlyArray<[string, RegExp]> = [
  ["total PSS", /TOTAL PSS:\s+(\d+)/],
  ["native heap", /\n\s+Native Heap\s+(\d+)/],
  ["unknown", /\n\s+Unknown\s+(\d+)/],
  ["graphics", /Graphics:\s+(\d+)/],
  ["code", /Code:\s+(\d+)/],
  ["java heap", /Java Heap:\s+(\d+)/],
];

function describe(row: Map<string, number>): string {
  return [...row]
    .map(([name, value]) => `${name} ${value.toFixed(1)} MB`)
    .join(", ");
}

function scroll(serial: string): void {
  const size = /(\d+)x(\d+)/.exec(adb(serial, ["shell", "wm", "size"]));
  const width = Number(size?.[1] ?? 1080);
  const height = Number(size?.[2] ?? 2400);
  const x = String(Math.round(width / 2));
  for (let swipe = 0; swipe < swipes; swipe++) {
    adb(serial, [
      "shell",
      "input",
      "swipe",
      x,
      String(Math.round(height * 0.8)),
      x,
      String(Math.round(height * 0.2)),
      "150",
    ]);
    sleep(300);
  }
}

async function measure(serial: string, apk: string): Promise<void> {
  const name = applicationId();
  const results: Array<Map<string, number>> = [];
  try {
    for (let round = 1; round <= rounds; round++) {
      uninstall(serial, name);
      await install(serial, apk);
      const component =
        adb(serial, [
          "shell",
          "cmd",
          "package",
          "resolve-activity",
          "--brief",
          name,
        ])
          .trim()
          .split("\n")
          .at(-1) ?? "";
      adb(serial, ["shell", "am", "start", "-W", "-n", component]);
      sleep(3000);
      scroll(serial);
      sleep(seconds * 1000);
      const meminfo = adb(serial, ["shell", "dumpsys", "meminfo", name]);
      const row = new Map<string, number>();
      for (const [label, pattern] of ROWS) {
        const kilobytes = pattern.exec(meminfo)?.[1];
        if (kilobytes != null) row.set(label, Number(kilobytes) / 1024);
      }
      results.push(row);
      process.stdout.write(`round ${round}: ${describe(row)}\n`);
      adb(serial, ["shell", "am", "force-stop", name]);
    }
  } finally {
    uninstall(serial, name);
  }
  process.stdout.write(
    `median of ${results.length}: ${describe(medians(results))}\n`,
  );
}

enterApp(values.folder);
if (values.here)
  await measure(process.env.ANDROID_SERIAL ?? "", buildApp("android"));
else if (values.serial != null)
  await measure(phone(values.serial), buildApp("android"));
else if (values.device == null)
  throw new Error(
    "usage: node scripts/memory.ts --device=<emulator> | --serial=<phone> [--rounds=3] [--seconds=45] [--swipes=0], from the app's folder",
  );
else
  runOnDevice(values.device, import.meta.filename, [
    `--rounds=${rounds}`,
    `--seconds=${seconds}`,
    `--swipes=${swipes}`,
  ]);
