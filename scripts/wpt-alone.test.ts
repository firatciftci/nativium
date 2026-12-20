import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { project, repo } from "./test-cache-fixture.ts";

function alone(
  root: string,
  suites: string,
  stateDirectory: string,
): { status: number | null; output: string } {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (
      value != null &&
      !/^(?:VITEST|NATIVIUM_TEST_|NATIVIUM_FAST_PART$|NODE_OPTIONS$|SN_WPT_ONLY$)/.test(
        name,
      )
    )
      env[name] = value;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(repo, "scripts/wpt-alone.ts"), "--suites", suites, "1"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 200_000,
      env: {
        ...env,
        NATIVIUM_TEST_STORE: mkdtempSync(
          path.join(os.tmpdir(), "nativium-alone-store-"),
        ),
        NATIVIUM_WPT_ALONE_STATE: stateDirectory,
      },
    },
  );
  return { status, output: `${stdout}${stderr}` };
}

it(
  "runs each WPT case alone in its own process, the least recently isolated first, and flags a case that passes only after another ran",
  { timeout: 300_000 },
  () => {
    const root = project();
    writeFileSync(
      path.join(root, "test/wpt.0.test.ts"),
      `import process from "node:process";
import { expect, it } from "vitest";
const only = process.env.SN_WPT_ONLY ?? "";
let isPrepared = false;
it.for(["prepares", "needs preparation"].filter((name) => name.includes(only)))(
  "wPT %s",
  (name) => {
    if (name === "prepares") isPrepared = true;
    else expect(isPrepared).toBe(true);
  },
);
`,
    );
    const suites = path.join(root, "suites.json");
    writeFileSync(
      suites,
      JSON.stringify([
        {
          cases: ["prepares", "needs preparation"],
          files: ["test/wpt.0.test.ts"],
        },
      ]),
    );
    const stateDirectory = mkdtempSync(
      path.join(os.tmpdir(), "nativium-alone-state-"),
    );
    const first = alone(root, suites, stateDirectory);
    expect(first.status, first.output).toBe(0);
    expect(first.output).toMatch(
      /^alone ok: prepares \(test\/wpt\.0\.test\.ts/m,
    );
    const isolated = JSON.parse(
      readFileSync(path.join(stateDirectory, "isolated.json"), "utf8"),
    ) as Record<string, number>;
    expect(Object.keys(isolated)).toEqual(["prepares"]);
    const second = alone(root, suites, stateDirectory);
    expect(second.status, second.output).toBe(1);
    expect(second.output).toMatch(
      /^alone FAILED: needs preparation failed when it ran alone in test\/wpt\.0\.test\.ts/m,
    );
    expect(second.output).toContain(
      "wpt alone: 0 of 1 cases passed alone, the least recently isolated first",
    );
  },
);
