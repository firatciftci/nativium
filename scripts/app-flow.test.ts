import { expect, it } from "vitest";
import type { Step } from "./app-flow.ts";
import { isEveryStepPassing } from "./app-flow.ts";
import { failedChecks, isNotRun, judge } from "./expectations.ts";

type Run = { passed: boolean; ran: Array<string>; lines: Array<string> };

function step(name: string, isPassing = true, canRecover?: boolean): Step<Run> {
  const mark = (did: string, isDone: boolean) => async (run: Run) => {
    run.ran.push(did);
    return isDone;
  };
  return {
    name,
    check: mark(name, isPassing),
    ...(canRecover != null && { recover: mark(`recover ${name}`, canRecover) }),
  };
}

async function flow(...steps: Array<Step<Run>>): Promise<Run> {
  const run: Run = { passed: false, ran: [], lines: ["== lab"] };
  run.passed = await isEveryStepPassing(steps, run, (line) => {
    run.lines.push(line);
  });
  run.lines.push(`lab dev ${run.passed ? "ok" : "FAILED"}`);
  return run;
}

const known = (differences: Array<string>) => ({
  item: "ui/lab",
  bug: "the menu closes",
  differences,
});

it("runs every step and passes when each one does", async () => {
  const { passed, ran, lines } = await flow(step("open"), step("close"));
  expect(passed).toBe(true);
  expect(ran).toEqual(["open", "close"]);
  expect(lines).toEqual(["== lab", "lab dev ok"]);
});

it("goes on after a failed step that recovers, still failed, and reports a later failure of its own", async () => {
  const { passed, ran, lines } = await flow(
    step("open"),
    step("stays open", false, true),
    step("select Large"),
    step("select Email", false),
  );
  expect(passed).toBe(false);
  expect(ran).toEqual([
    "open",
    "stays open",
    "recover stays open",
    "select Large",
    "select Email",
  ]);
  const failed = failedChecks("lab", lines);
  expect(failed).toEqual([
    "step 2 of 4 failed",
    "step 4 of 4 failed",
    "lab dev FAILED",
  ]);
  expect(
    judge(failed, known(["step 2 of 4 failed", "lab dev FAILED"])).counted,
  ).toEqual(failed);
});

it.each([
  ["has no recovery", step("stays open", false)],
  ["can't recover", step("stays open", false, false)],
])(
  "names every step cut off by one that %s, and fails unless the entry names them too",
  async (_name, stuck) => {
    const { passed, ran, lines } = await flow(
      step("open"),
      stuck,
      step("select Large"),
      step("select Email"),
    );
    expect(passed).toBe(false);
    expect(ran).not.toContain("select Large");
    const failed = failedChecks("lab", lines);
    expect(failed).toEqual([
      "step 2 of 4 failed",
      "step 3 of 4 not run: select Large",
      "step 4 of 4 not run: select Email",
      "lab dev FAILED",
    ]);
    expect(failed.filter((line) => isNotRun(line))).toHaveLength(2);
    expect(
      judge(failed, known(["step 2 of 4 failed", "lab dev FAILED"])).counted,
    ).not.toEqual([]);
    expect(
      judge(
        failed,
        {
          item: "ui/lab",
          bug: "the menu closes",
          failing: { rate: "7 of 7", seen: "2026-12-21", symptoms: ["closed"] },
        },
        { closed: "^step 2 of 4 failed$|^lab dev FAILED$" },
      ).counted,
    ).toEqual([
      "step 3 of 4 not run: select Large",
      "step 4 of 4 not run: select Email",
    ]);
    expect(judge(failed, known(failed)).counted).toEqual([]);
  },
);
