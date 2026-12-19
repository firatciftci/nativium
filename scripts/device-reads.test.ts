import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { runSuite } from "./device-run.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "device-reads-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function suite(name: string, body: string) {
  const script = path.join(folder, `${name}.ts`);
  writeFileSync(script, `import { readFileSync } from "node:fs";\n${body}\n`);
  vi.stubEnv("SN_SIMULATOR_UDID", "U1");
  const silenced = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, "write").mockReturnValue(true),
  );
  try {
    const { result, reason } = await runSuite("selection", [], false, script);
    return reason == null ? { result } : { result, reason };
  } finally {
    for (const spy of silenced) spy.mockRestore();
    vi.unstubAllEnvs();
  }
}

it("passes a suite that reads only what it declares", async () => {
  expect(
    await suite(
      "declared",
      'readFileSync("packages/core/package.json"); readFileSync("scripts/device-selection.ts");',
    ),
  ).toEqual({ result: "pass" });
});

it("fails a passing suite that reads a file outside its declaration, naming the first", async () => {
  expect(
    await suite(
      "file",
      'readFileSync("packages/core/package.json"); readFileSync("README.md");',
    ),
  ).toEqual({
    result: "fail",
    reason: "read README.md outside its declared reads",
  });
});

it("starts a suite without the Nativium variables it doesn't declare, so its record's key covers every variable it can see", async () => {
  vi.stubEnv("SN_PLANTED", "1");
  expect(
    await suite(
      "variable",
      'if (process.env.SN_PLANTED != null) process.exit(1); readFileSync("packages/core/package.json");',
    ),
  ).toEqual({ result: "pass" });
});
