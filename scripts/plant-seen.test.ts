import type { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { afterAll, expect, it, vi } from "vitest";
import { isPlanted as isOraclePlanted } from "#core-test/oracle-reference";
import { isPlanted, PLANT_SEEN } from "./scheduler/shared.ts";

const repo = path.resolve(import.meta.dirname, "..");
const shared = path.join(import.meta.dirname, "scheduler", "shared.ts");
const root = mkdtempSync(path.join(os.tmpdir(), "plant-seen-test-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const BODIES = {
  unread: `it("reads no plant", () => {});\n`,
  read: `import { isPlanted } from ${JSON.stringify(shared)};\nit("reads the plant", () => { isPlanted("x"); });\n`,
  handed: `import { execFileSync } from "node:child_process";\nit("hands its own plant to a child", () => { execFileSync(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(`const { isPlanted } = await import(${JSON.stringify(shared)}); isPlanted("x");`)}], { env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: "x" } }); });\n`,
};

async function run(
  body: keyof typeof BODIES,
  plant: string,
): Promise<{ code: number | null; output: string }> {
  const own = mkdtempSync(path.join(root, `${body}-`));
  writeFileSync(path.join(own, "a.test.mjs"), BODIES[body]);
  writeFileSync(
    path.join(own, "vitest.config.mjs"),
    `export default { test: { globals: true, include: ["*.test.mjs"], globalSetup: [${JSON.stringify(path.join(import.meta.dirname, "test-plant-seen.ts"))}] } };\n`,
  );
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (
      value != null &&
      key !== PLANT_SEEN &&
      !/^(?:VITEST|NATIVIUM_TEST_|NODE_OPTIONS$)/.test(key)
    )
      env[key] = value;
  const child = spawn(
    process.execPath,
    [path.join(repo, "node_modules", "vitest", "vitest.mjs"), "run"],
    { cwd: own, env: { ...env, NATIVIUM_SCHEDULER_PLANT: plant } },
  );
  const chunks: Array<string> = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk.toString("utf8"));
    });
  const code = await new Promise<number | null>((resolve) =>
    child.on("close", resolve),
  );
  return { code, output: stripVTControlCharacters(chunks.join("")) };
}

it("a run that sets NATIVIUM_SCHEDULER_PLANT fails when no isPlanted call in a process that inherited it sees it, as when each test hands its own plant to the processes it starts, and passes when one does, with a control that lets the unseen plant pass", async () => {
  const [unread, read, handed, control] = await Promise.all([
    run("unread", "x"),
    run("read", "x"),
    run("handed", "x"),
    run("unread", "x,unseen-plant-passes"),
  ]);
  expect(unread.output).toContain("proved nothing");
  expect(unread.code).toBe(1);
  expect(read.output).not.toContain("proved nothing");
  expect(read.code).toBe(0);
  expect(handed.output).toContain("proved nothing");
  expect(handed.code).toBe(1);
  expect(control.code).toBe(0);
}, 120_000);

it("the oracle's copy of isPlanted, which packages/core can't import from scripts, answers and records each plant exactly as the scheduler's does", () => {
  const plants = [
    "x,inherited-control-run",
    "x",
    "y,inherited-control-run",
    "",
  ];
  const answers = [isPlanted, isOraclePlanted].map((read) =>
    plants.map((plant, index) => {
      const seen = path.join(
        root,
        `seen-${read === isPlanted ? "scheduler" : "oracle"}-${index}`,
      );
      writeFileSync(seen, "");
      vi.stubEnv("NATIVIUM_SCHEDULER_PLANT", plant);
      vi.stubEnv(PLANT_SEEN, seen);
      const isOn = read("x");
      vi.unstubAllEnvs();
      return [isOn, readFileSync(seen, "utf8")];
    }),
  );
  expect(answers[0]?.[0]).toEqual([true, "x\n"]);
  expect(answers[1]).toEqual(answers[0]);
});
