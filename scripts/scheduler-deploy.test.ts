import type { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  guarded,
  here,
  made,
  within,
} from "./scheduler-fixture.ts";

function refusedArguments(
  plant: string,
): Array<{ call: string; status: number | null; output: string }> {
  const root = path.join(here, "..", "..");
  const calls: Array<Array<string>> = [
    ["scripts/fast-plan.ts", "--help"],
    ["scripts/scheduler/cli.ts", "run", "--bogus", "--", "true"],
    ["scripts/scheduler/cli.ts", "fast", "mac", "--bogus"],
    ["scripts/scheduler/cli.ts", "fast", "mac", "extra"],
    ["scripts/scheduler/cli.ts", "status", "--help"],
    ["scripts/scheduler/cli.ts", "gate", "abc", "--driver", "x", "--bogus"],
    ["scripts/scheduler/coordinator.ts", "--help"],
    ["scripts/scheduler/worker.ts", "--help"],
    ["scripts/scheduler/install.ts", "--help"],
  ];
  const home = mkdtempSync(path.join(os.tmpdir(), "scheduler-args-"));
  made.push(home);
  return calls.map((call) => {
    const result = spawnSync(process.execPath, call, {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        HOME: home,
        PATH: process.env.PATH ?? "",
        NATIVIUM_SCHEDULER_URL: "http://127.0.0.1:9",
        NATIVIUM_SCHEDULER_TOKEN: "none",
        NATIVIUM_SCHEDULER_PLANT: plant,
      },
    });
    return {
      call: call.join(" "),
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
    };
  });
}

function bundleLoads(plant: string): Array<string> {
  const repo = mkdtempSync(path.join(os.tmpdir(), "scheduler-bundle-repo-"));
  made.push(repo);
  mkdirSync(path.join(repo, "scripts", "scheduler"), { recursive: true });
  for (const name of readdirSync(here))
    if (name.endsWith(".ts") && !name.endsWith(".test.ts"))
      copyFileSync(
        path.join(here, name),
        path.join(repo, "scripts", "scheduler", name),
      );
  copyFileSync(
    path.join(here, "..", "fast-plan.ts"),
    path.join(repo, "scripts", "fast-plan.ts"),
  );
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    ["commit", "-qm", "checkout"],
  ])
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, stdio: "ignore" },
    );
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir } = bundle(${JSON.stringify(repo)}, "HEAD"); process.stdout.write(dir);`;
  const dir = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  const failures: Array<string> = [];
  for (const [entry, args, expected] of [
    ["cli.ts", [], "usage: node scripts/scheduler/cli.ts"],
    [
      "coordinator.ts",
      ["--load-check"],
      "usage: node scripts/scheduler/coordinator.ts",
    ],
    ["worker.ts", ["--load-check"], "usage: node scripts/scheduler/worker.ts"],
  ] as const) {
    const result = spawnSync(
      process.execPath,
      [path.join("scripts", "scheduler", entry), ...args],
      {
        cwd: dir,
        encoding: "utf8",
        timeout: 20_000,
        env: { HOME: os.homedir(), PATH: process.env.PATH ?? "" },
      },
    );
    if (!result.stderr.includes(expected))
      failures.push(`${entry}: ${result.stderr.slice(0, 300)}`);
  }
  rmSync(dir, { recursive: true, force: true });
  return failures;
}

function deployed(plant: string): string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "scheduler-deploy-"));
  const git = (args: Array<string>): void => {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, stdio: "ignore" },
    );
  };
  git(["init", "-q"]);
  mkdirSync(path.join(repo, "scripts", "scheduler"), { recursive: true });
  writeFileSync(
    path.join(repo, "scripts", "scheduler", "worker.ts"),
    "landed\n",
  );
  writeFileSync(path.join(repo, "scripts", "fast-plan.ts"), "sizing\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "landed"]);
  writeFileSync(
    path.join(repo, "scripts", "scheduler", "worker.ts"),
    "unlanded\n",
  );
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir } = bundle(${JSON.stringify(repo)}, "HEAD"); process.stdout.write(dir);`;
  const dir = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  const text = readFileSync(
    path.join(dir, "scripts", "scheduler", "worker.ts"),
    "utf8",
  );
  rmSync(dir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
  return text;
}

function fullAppend(plant: string): string {
  const code = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const ledger = new Ledger(process.argv[1]);
    ledger.db.exec("PRAGMA max_page_count = 40");
    ledger.db.prepare("INSERT INTO jobs (id, spec, state, submitted) VALUES (1, '{}', 'running', 0)").run();
    try {
      for (let i = 0; i < 50; i += 1) ledger.append(1, new Uint8Array(20000), true);
    } catch (error) {
      process.stdout.write(error.errcode + " " + error.message + (ledger.db.isTransaction ? " (in a transaction)" : ""));
    }`;
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-full-"));
  made.push(state);
  return execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code, state],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
}

async function deployedWhileRunning(
  plant: string,
): Promise<{
  drained: string;
  isFinishedFirst: boolean;
  first: { exit: number | null; output: string };
  second: { exit: number | null; output: string };
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const first = scheduler.run([
    "--",
    "sh",
    "-c",
    "echo started; sleep 2; echo finished",
  ]);
  await didHappen(() => first.output().includes("started\n"), 10_000);
  const drainer = guarded(
    [
      "--input-type=module",
      "-e",
      `const { drain } = await import(${JSON.stringify(path.join(here, "install.ts"))}); await drain();`,
    ],
    { env: scheduler.env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let drained = "";
  drainer.stderr?.on("data", (data: Buffer) => {
    drained += data.toString();
  });
  let isExited = false;
  const drainExit = new Promise<number>((resolve) => {
    drainer.on("exit", (code) => {
      isExited = true;
      resolve(code ?? 1);
    });
  });
  await didHappen(() => isExited || drained.includes("waits for job"), 2000);
  const second = scheduler.run(["--", "echo", "second"]);
  await within(drainExit, 10_000);
  const isFinishedFirst = first.output().includes("finished\n");
  await scheduler.restart(300, "SIGTERM", () => {
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
    );
    db.exec(
      "ALTER TABLE jobs DROP COLUMN peak; ALTER TABLE jobs DROP COLUMN cpu; ALTER TABLE jobs DROP COLUMN load; ALTER TABLE jobs DROP COLUMN granted; ALTER TABLE jobs DROP COLUMN given; ALTER TABLE jobs DROP COLUMN preempted; ALTER TABLE jobs DROP COLUMN lost; ALTER TABLE jobs DROP COLUMN disk; ALTER TABLE jobs DROP COLUMN used; ALTER TABLE workers DROP COLUMN free; ALTER TABLE workers DROP COLUMN total; DROP TABLE reclaims; PRAGMA user_version = 2;",
    );
    db.close();
  });
  const [firstExit, secondExit] = await Promise.all([
    within(first.done, 10_000),
    within(second.done, 10_000),
  ]);
  scheduler.stop();
  return {
    drained,
    isFinishedFirst,
    first: { exit: firstExit, output: first.output() },
    second: { exit: secondExit, output: second.output() },
  };
}

describe("the scheduler", () => {
  it("refuses an unknown argument to fast-plan.ts, cli.ts, coordinator.ts, worker.ts, and install.ts with exit 2 and a usage line before starting anything, and the lenient control exits 0", ({
    expect,
  }) => {
    for (const { call, status, output } of refusedArguments("")) {
      expect(status, `${call}\n${output}`).toBe(2);
      expect(output, call).toContain("usage: node scripts/");
      expect(output, call).not.toContain("fast: ");
      expect(output, call).not.toContain("infrastructure failure");
    }
    for (const { call, status } of refusedArguments("lenient-args"))
      expect(status, call).toBe(0);
  });

  it("loads every entry point of the deploy bundle install.ts builds, and the control whose bundle leaves out fast-plan.ts can't load cli.ts", ({
    expect,
  }) => {
    expect(bundleLoads("")).toEqual([]);
    const planted = bundleLoads("bundle-without-fast-plan");
    expect(planted).toHaveLength(1);
    expect(planted[0]).toMatch(/^cli\.ts: .*ERR_MODULE_NOT_FOUND/s);
  });

  it("deploys the scheduler from the landed commit, not from the checkout it runs in, and the control that deploys the checkout ships unlanded code", ({
    expect,
  }) => {
    expect(deployed("")).toBe("landed\n");
    expect(deployed("deploy-worktree")).toBe("unlanded\n");
  });

  it("keeps a full ledger's own error when SQLite already rolled its transaction back, and the control masks it with a rollback outside a transaction", ({
    expect,
  }) => {
    expect(fullAppend("")).toBe("13 database or disk is full");
    expect(fullAppend("rollback")).toBe(
      "1 cannot rollback - no transaction is active",
    );
  });
  it("drains a deploy until its running job ends, then migrates the ledger keeping the job queued meanwhile, and the controls deploy at once and drop the queued job", async ({
    expect,
  }) => {
    const [kept, early, dropped] = await Promise.all([
      deployedWhileRunning(""),
      deployedWhileRunning("no-drain"),
      deployedWhileRunning("schema-drop"),
    ]);
    expect(kept.drained).toMatch(
      /the deploy waits for job 1 \(sh -c echo started; sleep 2; echo finished\) on w1, running \d+ s of its 1800 s run limit/,
    );
    expect(kept.isFinishedFirst, kept.first.output).toBe(true);
    expect(kept.first.exit, kept.first.output).toBe(0);
    expect(kept.first.output).toMatch(/started\nfinished\n/);
    expect(kept.second.exit, kept.second.output).toBe(0);
    expect(kept.second.output).toContain("second\n");
    expect(early.isFinishedFirst, early.drained).toBe(false);
    expect(dropped.second.exit, dropped.second.output).not.toBe(0);
  });
});
