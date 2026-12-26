import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { cluster, committedRepo } from "./scheduler-fixture.ts";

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
    await run.done;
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

async function racySnapshot(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  while (Date.now() % 1000 > 300) await delay(20);
  const repo = committedRepo(scheduler.root, { file: "first\n" });
  writeFileSync(path.join(repo, "file"), "third\n");
  await delay(1200);
  const run = scheduler.run(["--here", "--", "cat", "file"], { CWD: repo });
  await run.done;
  scheduler.stop();
  return (
    run
      .output()
      .split("\n")
      .find((line) => line !== "" && !line.startsWith("scheduler:")) ?? ""
  );
}

async function foldersAfterRemoval(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root, { ".gitignore": "built\n" });
  for (const folder of ["kept", "removed"]) {
    mkdirSync(path.join(repo, folder));
    writeFileSync(path.join(repo, folder, "file"), "");
  }
  const run = async (command: string): Promise<string> => {
    const job = scheduler.run(["--here", "--", "sh", "-c", command], {
      CWD: repo,
    });
    await job.done;
    return job.output();
  };
  await run("touch kept/built removed/built");
  rmSync(path.join(repo, "removed"), { recursive: true });
  const output = await run("echo found: */built");
  scheduler.stop();
  return /found: (.*)/.exec(output)?.[1] ?? output;
}

describe("the scheduler", () => {
  it("removes a folder that the job's commit doesn't have even when only ignored files are left in it, keeps the ignored files beside tracked ones, and the control leaves the folder", async ({
    expect,
  }) => {
    const [cleaned, planted] = await Promise.all([
      foldersAfterRemoval(""),
      foldersAfterRemoval("checkout-leftovers"),
    ]);
    expect(cleaned).toBe("kept/built");
    expect(planted).toBe("kept/built removed/built");
  });

  it("snapshots a file rewritten at the same size in the same second as its index entry, by keeping the copied index's times so git rehashes the racy entry, and the control that copies the index plainly submits the stale content", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      racySnapshot(""),
      racySnapshot("plain-index-copy"),
    ]);
    expect(kept).toBe("third");
    expect(planted).toBe("first");
  });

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
