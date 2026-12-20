import type { Buffer } from "node:buffer";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import {
  cluster,
  committedRepo,
  CREDENTIAL,
  guarded,
  here,
  staged,
  within,
} from "./scheduler-fixture.ts";

const { packageManager } = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
) as { packageManager: string };
const lock = readFileSync(
  path.join(import.meta.dirname, "..", "pnpm-lock.yaml"),
  "utf8",
);
const managerLock = lock.slice(0, lock.indexOf("\n---\n", 1) + 5);

async function claimedGate(
  plant: string,
  wanted = "gate",
): Promise<{ output: string; environment: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--class",
    wanted,
    "--env",
    "NATIVIUM_SCHEDULER_CLASS=gate",
    "--",
    "sh",
    "-c",
    "echo class=$NATIVIUM_SCHEDULER_CLASS",
  ]);
  await within(run.done, 10_000);
  scheduler.stop();
  return {
    output: run.output(),
    environment: /class=\w+/.exec(run.output())?.[0] ?? "",
  };
}

async function mismatchedToolchain(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { toolchain: "fake=a" });
  const run = scheduler.run(["--toolchain", "fake=b", "--", "echo", "ran"]);
  const exit = await within(run.done, 6000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function wrongTree(
  plant: string,
): Promise<{ exit: number | null; log: string }> {
  return staged(plant, { file: "one\n" }, ["cat", "file"], {
    tree: "0".repeat(40),
  });
}

async function fullFast(plant: string, isGate = false): Promise<string> {
  const scheduler = await cluster(plant);
  await Promise.all([
    scheduler.worker("mac", { dims: "os=darwin", memory: 20_000 }),
    scheduler.worker("linux", { dims: "os=linux", memory: 20_000 }),
  ]);
  const repo = committedRepo(scheduler.root, {
    ".gitignore": "node_modules\n",
    "pnpm-lock.yaml": `${
      managerLock
    }lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n`,
    "package.json": JSON.stringify({
      name: "full",
      private: true,
      packageManager,
      scripts: { fast: "sh fast.sh" },
    }),
    "fast.sh":
      'echo "part=$NATIVIUM_FAST_PART os=$(uname -s) workers=$NATIVIUM_JOB_WORKERS memory=$NATIVIUM_JOB_MEMORY_MB"\n',
  });
  const client = guarded(
    [
      path.join(here, "cli.ts"),
      "fast",
      "full",
      "--checkout",
      "full",
      ...(isGate ? ["--gate"] : []),
    ],
    {
      cwd: repo,
      env: {
        ...scheduler.env,
        ...(isGate && { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL }),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  client.stdout?.on("data", (data: Buffer) => {
    output += String(data);
  });
  client.stderr?.on("data", (data: Buffer) => {
    output += String(data);
  });
  await within(
    new Promise((resolve) => {
      client.on("close", resolve);
    }),
    20_000,
  );
  scheduler.stop();
  return output;
}

async function hereOutput(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root);
  const run = scheduler.run(
    [
      "--class",
      "device",
      "--here",
      "--",
      "sh",
      "-c",
      "basename $PWD; cat file",
    ],
    { CWD: repo },
  );
  await run.done;
  scheduler.stop();
  return run.output();
}

describe("the scheduler", () => {
  it("runs a job on a snapshot of the client's worktree, uncommitted changes included, and passes its output and exit code through", async ({
    expect,
  }) => {
    const scheduler = await cluster();
    await scheduler.worker("w1");
    const repo = committedRepo(scheduler.root);
    writeFileSync(path.join(repo, "file"), "uncommitted\n");
    const run = scheduler.run(
      [
        "--dim",
        "pool=test",
        "--checkout",
        "repo",
        "--",
        "sh",
        "-c",
        "cat file; exit 3",
      ],
      { CWD: repo },
    );
    expect(await run.done, run.output()).toBe(3);
    expect(run.output()).toContain("uncommitted");
    scheduler.stop();
  });

  it("runs an unpartitioned fast on a Mac worker for fast full, with no NATIVIUM_FAST_PART, and the control that partitions it runs only the Mac part", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      fullFast(""),
      fullFast("full-partitioned"),
    ]);
    expect(kept, kept).toMatch(
      new RegExp(String.raw`part= os=${os.type()} workers=\d+ memory=\d+\n`),
    );
    expect(kept).toMatch(/started on mac-host/);
    expect(planted).toContain("part=mac");
  });

  it("submits a fast part, gate or agent, as one job that asks for up to its ceiling of workers and their memory, at most the host has, and plans inside the part", async ({
    expect,
  }) => {
    const outputs = await Promise.all([fullFast(""), fullFast("", true)]);
    for (const output of outputs) {
      expect(output.match(/^scheduler: job /gm), output).toHaveLength(1);
      const given = Number(/workers=(\d+) /.exec(output)?.[1]);
      expect(Number(/memory=(\d+)/.exec(output)?.[1])).toBe(20_000);
      expect(given).toBeGreaterThanOrEqual(1);
      expect(given).toBeLessThanOrEqual(
        Math.max(2, os.availableParallelism() - 1),
      );
    }
  });

  it("runs a job with --here on a snapshot of the client's worktree in a checkout named for the worktree and the class, and the control that drops --here runs it outside any checkout", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      hereOutput(""),
      hereOutput("here"),
    ]);
    expect(kept).toMatch(/^repo-device\ncommitted$/m);
    expect(planted).not.toContain("committed");
  });

  it("runs a job that claims the gate class without the gate's credential in the fast class, with a line saying so, and the control that trusts the claim runs it as a gate", async ({
    expect,
  }) => {
    const kept = await claimedGate("");
    expect(kept.output).toMatch(
      /job \d+ asked for the gate class without the gate's credential, so it runs in the fast class/,
    );
    expect(kept.environment).toBe("class=fast");
    const planted = await claimedGate("gate-identity");
    expect(planted.output).not.toContain("without the gate's credential");
    expect(planted.environment).toBe("class=gate");
  });

  it("gives a job its own class in NATIVIUM_SCHEDULER_CLASS over a stray one in its environment, and the control lets the stray one through", async ({
    expect,
  }) => {
    const kept = await claimedGate("", "fast");
    expect(kept.environment).toBe("class=fast");
    const planted = await claimedGate("class-env", "fast");
    expect(planted.environment).toBe("class=gate");
  });

  it("tells a job the memory it was granted in NATIVIUM_JOB_MEMORY_MB, so a fast part can size its parallelism to it", async ({
    expect,
  }) => {
    const scheduler = await cluster("");
    await scheduler.worker("w1", { memory: 2000 });
    const run = scheduler.run([
      "--mem",
      "700",
      "--",
      "sh",
      "-c",
      "echo memory=$NATIVIUM_JOB_MEMORY_MB",
    ]);
    await within(run.done, 10_000);
    scheduler.stop();
    expect(run.output()).toContain("memory=700\n");
  });

  it("refuses a job with an infrastructure failure naming the ledger when it can't write it", async ({
    expect,
  }) => {
    const scheduler = await cluster("ledger-full");
    await scheduler.worker("w1");
    const run = scheduler.run(["--", "echo", "x".repeat(60_000)]);
    expect(await within(run.done, 6000), run.output()).toBe(75);
    expect(run.output()).toMatch(
      /infrastructure failure: the scheduler's ledger in .* can't be written \(.*\), and its disk has [\d.]+ MB free; free space there/,
    );
    scheduler.stop();
  });

  it("refuses a job whose declared toolchain no worker has, naming both, and the control that ignores toolchains runs it", async ({
    expect,
  }) => {
    const kept = await mismatchedToolchain("");
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain(
      "w1-host has fake a, and the job needs fake b",
    );
    const planted = await mismatchedToolchain("toolchain");
    expect(planted.exit, planted.output).toBe(0);
  });

  it("refuses to run on a checkout whose tree isn't the requested one, and the control without the check runs on it", async ({
    expect,
  }) => {
    const kept = await wrongTree("");
    expect(kept.exit, kept.log).toBe(75);
    expect(kept.log).toMatch(
      /the checkout on w1-host has tree \w+, not the requested 0{40}/,
    );
    const planted = await wrongTree("tree-check");
    expect(planted.exit, planted.log).toBe(0);
  });
});
