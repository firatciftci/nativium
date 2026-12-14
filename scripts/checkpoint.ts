import { spawnSync } from "cross-spawn";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const ORACLE_SCALE = "2.625";

const steps: Array<{
  name: string;
  command: Array<string>;
  env?: Record<string, string>;
}> = [
  { name: "web-gaps", command: ["pnpm", "run", "web-gaps"] },
  { name: "lint", command: ["pnpm", "run", "lint"] },
  { name: "knip", command: ["pnpm", "exec", "knip"] },
  { name: "size", command: ["pnpm", "run", "size"] },
  { name: "build:node", command: ["pnpm", "run", "build:node"] },
  { name: "khronos", command: ["pnpm", "run", "gpu:khronos"] },
  {
    name: `oracle at ${ORACLE_SCALE}x`,
    command: [
      "node",
      "scripts/heavy.ts",
      "--mem=12000",
      "pnpm",
      "exec",
      "vitest",
      "run",
      "tools/oracle",
    ],
    env: { SN_ORACLE_SCALE: ORACLE_SCALE },
  },
  { name: "corpus headless", command: ["pnpm", "run", "corpus", "headless"] },
  ...[
    ["ios", "sn-shared"],
    ["android", "sn-android"],
  ].map(([lane = "", device = ""]) => ({
    name: `corpus ${lane}`,
    command: [
      "node",
      "scripts/heavy.ts",
      `--device=${device}`,
      "--mem=6000",
      "node",
      "scripts/corpus.ts",
      lane,
    ],
  })),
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
