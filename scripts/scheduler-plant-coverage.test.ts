import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

const scripts = import.meta.dirname;

function plantsIn(sources: Array<string>): Set<string> {
  const names = new Set<string>();
  for (const source of sources)
    for (const [, name] of source.matchAll(/isPlanted\(\s*"([^"]+)"/g))
      if (name != null) names.add(name);
  return names;
}

function untested(sources: Array<string>, tests: string): Array<string> {
  return [...plantsIn(sources)].filter(
    (name) =>
      !new RegExp(`["'\`,]${name.replaceAll("-", String.raw`\-`)}["'\`,]`).test(
        tests,
      ),
  );
}

function read(dir: string, suffix: string): Array<string> {
  return readdirSync(dir)
    .filter((file) => file.endsWith(suffix))
    .map((file) => readFileSync(path.join(dir, file), "utf8"));
}

describe("the scheduler's plants", () => {
  it("are each named by at least one test, so no planted fault ships without a test that plants it, and a source with a plant no test names is caught", ({
    expect,
  }) => {
    const sources = read(path.join(scripts, "scheduler"), ".ts");
    const tests = read(scripts, ".test.ts").join("\n");
    expect(plantsIn(sources).size).toBeGreaterThan(100);
    expect(untested(sources, tests)).toEqual([]);
    const unnamed = ["never", "tested"].join("-");
    expect(
      untested([...sources, `if (isPlanted("${unnamed}")) return;`], tests),
    ).toEqual([unnamed]);
  });
});
