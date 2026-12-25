import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { judgeAppErrors } from "./app-errors.ts";
import { classify } from "./device-run.ts";

const root = path.resolve(import.meta.dirname, "..");
const LOG = `  ➜  Local:   http://localhost:50665/
sn-ios connected
[sn-ios] the app logged Uncaught in the middle of a line
[sn-ios] Uncaught TypeError: x is not a function
    at press (src/App.svelte:3:5)
    at run (src/App.svelte:9:1)
[device] Uncaught the page is closed
[sn-ios] Uncaught (in promise) core rejected op 7
`;

it("counts every uncaught error and unhandled rejection in the dev server's log, and notes a known one with its reason", () => {
  const ios = judgeAppErrors(LOG, { platform: "ios" });
  expect(ios.counted).toEqual([
    "app error: Uncaught TypeError: x is not a function at press (src/App.svelte:3:5)",
    "app error: Uncaught (in promise) core rejected op 7",
  ]);
  expect(ios.noted).toHaveLength(1);
  expect(ios.noted[0]).toMatch(
    /^expected app error: Uncaught the page is closed \(.+\)$/,
  );
  expect(judgeAppErrors(LOG, { platform: "android" }).counted).toContain(
    "app error: Uncaught the page is closed",
  );
});

it("excuses an error only while the suite says another check judges it", () => {
  const from = LOG.indexOf("[sn-ios] Uncaught TypeError");
  const to = LOG.indexOf("[device]");
  const { counted, noted } = judgeAppErrors(LOG, {
    platform: "ios",
    excuses: [{ from, to, why: "the harness reports it" }],
  });
  expect(counted).toEqual([
    "app error: Uncaught (in promise) core rejected op 7",
  ]);
  expect(noted[0]).toContain("(the harness reports it)");
});

function suite(code: string): { status: number | null; stdout: string } {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      String.raw`const { startDev } = await import(${JSON.stringify(path.join(root, "scripts/device.ts"))});
       const dev = await startDev("apps/counter", { launch: ["headless"], ready: "true" });
       try { ${code} } finally { await dev.close(); }
       process.stdout.write("every check passed\n");
       process.exitCode = 0;`,
    ],
    { cwd: root, encoding: "utf8", timeout: 120_000 },
  );
  expect(stdout, stderr).toContain("every check passed");
  return { status, stdout };
}

it("fails a suite whose checks all pass when its app reports an uncaught error, and names the error", () => {
  const planted = suite(
    `await dev.drive("eval", ["Promise.reject(new Error('planted')), 1"]);`,
  );
  expect(planted.status).toBe(1);
  expect(planted.stdout).toMatch(
    /^counter: app error: Uncaught Error: planted/m,
  );
  expect(classify(planted.status, planted.stdout, false)).toEqual({
    result: "fail",
    reason: expect.stringMatching(/^app error: .*planted/) as string,
  });
  expect(suite(`await dev.drive("eval", ["1"]);`).status).toBe(0);
}, 240_000);
