import type { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { expect, it } from "vitest";
import { registeredControls } from "./step-controls.ts";

const repo = path.resolve(import.meta.dirname, "..");

async function runWeakened(
  name: string,
  title: string,
): Promise<{ isRed: boolean; output: string }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value != null && !/^(?:VITEST|NATIVIUM_TEST_|NODE_OPTIONS$)/.test(key))
      env[key] = value;
  const child = spawn(
    process.execPath,
    [
      path.join(repo, "node_modules", "vitest", "vitest.mjs"),
      "run",
      "scripts/controls.test.ts",
      "-t",
      `^${title.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)}$`,
    ],
    { cwd: repo, env: { ...env, NATIVIUM_WEAKEN: name } },
  );
  const chunks: Array<string> = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk.toString("utf8"));
    });
  await new Promise((resolve) => child.on("close", resolve));
  const output = stripVTControlCharacters(chunks.join(""));
  return { isRed: /Tests\s+1 failed/.test(output), output };
}

async function unproven(
  pairs: Array<{ name: string; title: string }>,
): Promise<Array<string>> {
  const found: Array<string> = [];
  const queue = [...pairs];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next != null; next = queue.shift()) {
      const { isRed, output } = await runWeakened(next.name, next.title);
      if (!isRed)
        found.push(
          `${next.name}: "${next.title}" stays green with the step weakened to pass without running\n${output.slice(-600)}`,
        );
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return found.toSorted((left, right) => left.localeCompare(right));
}

it(
  "every control turns red when a step it names is weakened to pass without running",
  { timeout: 600_000 },
  async () => {
    const registered = registeredControls(
      readFileSync(path.join(repo, "scripts/controls.test.ts"), "utf8"),
    );
    const pairs = registered.flatMap(({ steps: names, title }) =>
      names.map((name) => ({ name, title })),
    );
    expect(pairs.length).toBeGreaterThanOrEqual(16);
    const exclusions = registered.find(({ steps: names }) =>
      names.includes("EXCLUSIONS"),
    );
    expect(exclusions).toBeDefined();
    expect(
      await unproven([
        ...pairs,
        { name: "CLIPPY", title: exclusions?.title ?? "" },
      ]),
    ).toEqual([
      expect.stringMatching(
        /^CLIPPY: "exclusions fails on a skipped test without an entry, and passes once it has one" stays green/,
      ),
    ]);
  },
);
