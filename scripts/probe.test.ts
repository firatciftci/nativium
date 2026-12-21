import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { ranTo, runProbe } from "./probe.ts";

const saved = process.env.NATIVIUM_SCHEDULER_PLANT;

afterEach(() => {
  if (saved == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
  else process.env.NATIVIUM_SCHEDULER_PLANT = saved;
});

function node(script: string): [string, Array<string>] {
  return [process.execPath, ["-e", script]];
}

describe("runProbe", () => {
  it("returns a probe's exit and output when it exits as expected and prints its marker line, and throws with the output when it exits otherwise, prints no marker line, or never starts, while the control that skips the marker check passes a probe that printed none", () => {
    expect(
      runProbe(...node(`console.log("env=abc"); console.log("reached")`), {
        marker: "reached",
      }),
    ).toEqual({ exit: 0, output: "env=abc\nreached\n" });
    expect(
      runProbe(...node(`console.log("env=abc"); process.exit(3)`), {
        marker: /^env=\w+$/,
        exit: 3,
      }).exit,
    ).toBe(3);
    expect(() =>
      runProbe(...node(`console.log("reached"); process.exit(1)`), {
        marker: "reached",
      }),
    ).toThrow(
      /exited 1, not 0, so it never reached what it measures:\nreached/,
    );
    expect(() =>
      runProbe(...node(`console.log("almost reached")`), { marker: "reached" }),
    ).toThrow(/printed no line reached, so it never reached/);
    expect(() =>
      runProbe("nativium-no-such-probe", [], { marker: "reached" }),
    ).toThrow(/exited null, not 0 and printed no line reached/);
    process.env.NATIVIUM_SCHEDULER_PLANT = "no-marker-check";
    expect(
      runProbe(...node(`console.log("almost reached")`), { marker: "reached" })
        .exit,
    ).toBe(0);
  });
});

describe("ranTo", () => {
  it("passes a result that exited as expected with its marker line, and throws for a job that never ran, one that ran but stopped short of its marker, and one that exited otherwise, while the control that skips the marker check passes the one that stopped short", () => {
    expect(() => {
      ranTo({ exit: 0, output: "scheduler: job 7\nstarted\n" }, "started");
    }).not.toThrow();
    expect(() => {
      ranTo({ exit: 124, output: "started\n" }, "started", 124);
    }).not.toThrow();
    expect(() => {
      ranTo({ exit: null, output: "" }, "started");
    }).toThrow(/exited null, not 0 and printed no line started/);
    expect(() => {
      ranTo({ exit: 0, output: "scheduler: job 7\n" }, /^started$/);
    }).toThrow(/printed no line \/\^started\$\//);
    expect(() => {
      ranTo({ exit: 75, output: "started\n" }, "started");
    }).toThrow(/exited 75, not 0/);
    process.env.NATIVIUM_SCHEDULER_PLANT = "no-marker-check";
    expect(() => {
      ranTo({ exit: 0, output: "scheduler: job 7\n" }, "started");
    }).not.toThrow();
  });
});
