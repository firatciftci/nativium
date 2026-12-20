import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { cluster, committedRepo, within } from "./scheduler-fixture.ts";

async function pinnedSeries(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root, { file: "first\n" });
  const pinned = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  const outputs: Array<string> = [];
  for (const text of ["second", "third", "fourth"]) {
    const run = scheduler.run(
      ["--here", "--commit", pinned, "--", "cat", "file"],
      { CWD: repo },
    );
    await within(run.done, 30_000);
    outputs.push(
      run
        .output()
        .split("\n")
        .find((line) => line !== "" && !line.startsWith("scheduler:")) ?? "",
    );
    writeFileSync(path.join(repo, "file"), `${text}\n`);
  }
  scheduler.stop();
  return outputs;
}

describe("the scheduler", () => {
  it("runs every job of a series pinned with --commit on that commit's tree, even when the worktree changes between submissions, and the control that snapshots the worktree runs each on the tree of its moment", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      pinnedSeries(""),
      pinnedSeries("commit-ignored"),
    ]);
    expect(kept).toEqual(["first", "first", "first"]);
    expect(planted).toEqual(["first", "second", "third"]);
  });
});
