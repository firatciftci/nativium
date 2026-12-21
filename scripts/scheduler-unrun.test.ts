import { describe, it } from "vitest";
import { digests, source, stale, unchecked } from "./scheduler-unrun.ts";

describe("a scheduler test's arms", () => {
  it("fail when their jobs never run, as recorded for each test file with the fixture it ran on: run node scripts/scheduler-unrun.ts for a file named here", ({
    expect,
  }) => {
    expect(unchecked()).toEqual([]);
  });

  it("are due for a new check at the next rung checkpoint once the scheduler's own code or the shared fixture changes, which turns nothing red, and aren't while both are as recorded", ({
    expect,
  }) => {
    const files = { linux: digests(), mac: digests() };
    expect(stale("linux", "fixture", files)).toEqual([]);
    for (const changed of ["scheduler/worker.ts", "scheduler-fixture.ts"]) {
      const read = (name: string): string =>
        name === changed ? `${source(name)}\n` : source(name);
      expect(stale("linux", "fixture", files, read), changed).not.toEqual([]);
      expect(unchecked(files, read), changed).toEqual([]);
    }
  });
});
