import { spawnSync } from "node:child_process";
import process from "node:process";
import { expect, it } from "vitest";
import { infrastructureOf, killedBy } from "./step-outcome.ts";

function killed(before: string): {
  code: number;
  signal: string | null;
  output: string;
} {
  const { status, signal, stdout } = spawnSync(
    process.execPath,
    [
      "-e",
      `process.stdout.write(${JSON.stringify(before)}, () => process.kill(process.pid, "SIGKILL"))`,
    ],
    { encoding: "utf8" },
  );
  return { code: status ?? 1, signal, output: stdout };
}

it("calls a step killed by a signal an infrastructure failure and names the signal", () => {
  const { code, signal, output } = killed(
    " RUN  v5.1.2\n ✓ scripts/fast.test.ts (3 tests)\n",
  );
  expect(signal).toBe("SIGKILL");
  expect(infrastructureOf({ name: "vitest", code, signal, output })).toBe(
    "infrastructure failure: vitest was killed by SIGKILL before its runner reported a test failure",
  );
});

it("keeps a killed step red when its test runner reported a failure first", () => {
  for (const before of [
    " FAIL  scripts/fast.test.ts > counts\nAssertionError: expected 1 to be 2\n",
    "\u{1B}[31m   × counts\u{1B}[39m 3ms\n",
    "test layout::grid ... FAILED\n",
    "test result: FAILED. 3 passed; 1 failed\n",
  ]) {
    const { code, signal, output } = killed(before);
    expect(signal).toBe("SIGKILL");
    expect(
      infrastructureOf({ name: "vitest", code, signal, output }),
      before,
    ).toBeNull();
  }
});

it("reads a wrapper's 128 plus signal exit as that signal", () => {
  expect(killedBy(137, null)).toBe("SIGKILL");
  expect(killedBy(143, null)).toBe("SIGTERM");
  expect(killedBy(1, null)).toBeNull();
  expect(killedBy(3, null)).toBeNull();
  expect(
    infrastructureOf({ name: "clippy", code: 137, signal: null, output: "" }),
  ).toBe(
    "infrastructure failure: clippy was killed by SIGKILL before its runner reported a test failure",
  );
});

it("keeps an ordinary failure red", () => {
  expect(
    infrastructureOf({
      name: "vitest",
      code: 1,
      signal: null,
      output: " FAIL  scripts/fast.test.ts\n",
    }),
  ).toBeNull();
});
