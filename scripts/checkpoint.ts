import { spawnSync } from "cross-spawn";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const ORACLE_SCALE = "2.625";
const TABLET =
  "adb -s $ANDROID_SERIAL shell wm size 2560x1600 && adb -s $ANDROID_SERIAL shell wm density 320";
const DEVICES: Array<{ lane: string; device: string; setup?: string }> = [
  { lane: "ios", device: "sn-ios" },
  { lane: "ios", device: "sn-ipad" },
  { lane: "android", device: "sn-android" },
  { lane: "android", device: "sn-android-2", setup: TABLET },
];

const steps: Array<{
  name: string;
  command: Array<string>;
  env?: Record<string, string>;
}> = [
  { name: "web-gaps", command: ["pnpm", "run", "web-gaps"] },
  { name: "lint", command: ["pnpm", "run", "lint"] },
  { name: "knip", command: ["pnpm", "run", "knip"] },
  { name: "size", command: ["pnpm", "run", "size"] },
  { name: "build:node", command: ["pnpm", "run", "build:node"] },
  {
    name: "never-run check",
    command: ["node", "scripts/scheduler-unrun.ts", "all"],
  },
  { name: "khronos", command: ["pnpm", "run", "gpu:khronos"] },
  {
    name: `oracle at ${ORACLE_SCALE}x`,
    command: ["pnpm", "exec", "vitest", "run", "tools/oracle"],
    env: { SN_ORACLE_SCALE: ORACLE_SCALE },
  },
  { name: "corpus headless", command: ["pnpm", "run", "corpus", "headless"] },
  ...DEVICES.flatMap(({ lane, device, setup }) =>
    [
      [`corpus ${lane} on ${device}`, "scripts/corpus.ts", lane],
      [`ladder apps on ${device}`, "scripts/apps-device.ts", "apps"],
    ].map(([name = "", script = "", argument = ""]) => ({
      name: setup == null ? name : `${name}, tablet size`,
      command: [
        "node",
        "scripts/device-run.ts",
        "run",
        "--on",
        device,
        "--",
        "zsh",
        "-c",
        [setup, "node scripts/binding.ts", `node ${script} ${argument}`]
          .filter((part) => part != null)
          .join(" && "),
      ],
    })),
  ),
];

const results: Array<[string, boolean, number]> = [];
for (const { name, command, env } of steps) {
  const [program = "", ...args] = command;
  process.stdout.write(`\n== ${name}\n`);
  const start = performance.now();
  const { status } = spawnSync(program, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  results.push([name, status === 0, (performance.now() - start) / 1000]);
}

process.stdout.write("\n== checkpoint\n");
for (const [name, isPassing, seconds] of results)
  process.stdout.write(
    `${isPassing ? "pass" : "FAIL"}  ${name} (${seconds.toFixed(0)} s)\n`,
  );
if (results.some(([, isPassing]) => !isPassing)) process.exitCode = 1;
