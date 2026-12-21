import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { ceiling, modelOf, need } from "./fast-plan.ts";
import { restartedBeside } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  committedRepo,
  CREDENTIAL,
  guarded,
  here,
  isAlive,
  mayRunOut,
  reached,
  staged,
  within,
} from "./scheduler-fixture.ts";
import { declarationOf } from "./test-environment.ts";

const { packageManager } = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
) as { packageManager: string };
const lock = readFileSync(
  path.join(import.meta.dirname, "..", "pnpm-lock.yaml"),
  "utf8",
);
const managerLock = lock.slice(0, lock.indexOf("\n---\n", 1) + 5);

function heldFolder(jobs: string): () => void {
  const held = path.join(jobs, "9999-1", "held");
  mkdirSync(held, { recursive: true });
  writeFileSync(path.join(held, "file"), "");
  chmodSync(held, 0o500);
  return () => chmodSync(held, 0o700);
}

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
  await within(run, 10_000);
  scheduler.stop();
  return {
    output: run.output(),
    environment: /class=\w+/.exec(run.output())?.[0] ?? "",
  };
}

async function claimedFast(
  plant: string,
): Promise<{ claimed: string; part: string; plain: string }> {
  const scheduler = await cluster(plant, { isStrict: true });
  await scheduler.worker("w1");
  const submitted = async (args: Array<string>): Promise<string> => {
    const run = scheduler.run([
      ...args,
      "--",
      "sh",
      "-c",
      "echo class=$NATIVIUM_SCHEDULER_CLASS",
    ]);
    await within(run, 10_000);
    return run.output();
  };
  const claimed = await submitted(["--class", "fast"]);
  const plain = await submitted(["--class", "background"]);
  const part = path.join(scheduler.root, "bin");
  mkdirSync(part);
  writeFileSync(
    path.join(part, "pnpm"),
    "#!/bin/sh\necho class=$NATIVIUM_SCHEDULER_CLASS\n",
    { mode: 0o755 },
  );
  const fast = scheduler.run([
    "--class",
    "fast",
    "--env",
    `PATH=${part}:/usr/bin:/bin`,
    "--",
    "pnpm",
    "fast",
  ]);
  await within(fast, 10_000);
  scheduler.stop();
  return { claimed, part: fast.output(), plain };
}

async function mismatchedToolchain(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { toolchain: "fake=a" });
  const run = scheduler.run(["--toolchain", "fake=b", "--", "echo", "ran"]);
  const exit = await within(run, 6000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output() };
}

async function toolchainDuringStartup(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  const first = await scheduler.worker("w1", { toolchain: "fake=a" });
  first.kill("SIGKILL");
  await new Promise((resolve) => {
    first.on("exit", resolve);
  });
  writeFileSync(path.join(scheduler.root, "w1", "none"), "sleep 1\n");
  const log = (): string =>
    readFileSync(path.join(scheduler.root, "w1.log"), "utf8");
  const banners = (): number =>
    log()
      .split("\n")
      .filter((line) => line.includes("scheduler worker w1 on")).length;
  void scheduler.worker("w1", { toolchain: "fake=a" }).catch(() => {});
  await reached(() => banners() === 2, 10_000, log);
  await delay(1000);
  const run = scheduler.run(["--toolchain", "fake=a", "--", "echo", "ran"]);
  const exit = await within(run, 40_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: `${run.output()}\n${log()}` };
}

async function pinnedToolchain(
  plant: string,
  reported: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1", { toolchain: reported });
  const repo = committedRepo(scheduler.root, {
    ".xcode-version": "27.3\n",
    "rust-toolchain.toml": '[toolchain]\nchannel = "1.99.1"\n',
  });
  const run = scheduler.run(["--checkout", "repo", "--", "echo", "ran"], {
    CWD: repo,
  });
  const exit = await within(run, 30_000);
  scheduler.stop();
  return { exit, output: run.output() };
}

async function wrongTree(
  plant: string,
): Promise<{
  exit: number | null;
  log: string;
  right: { exit: number | null; log: string };
}> {
  const command = ["cat", "file"];
  let right: { exit: number | null; log: string } = { exit: null, log: "" };
  const wrong = await staged(plant, { file: "one\n" }, command, {
    tree: "0".repeat(40),
    after: async (scheduler) => {
      const head = (format: string): string =>
        execFileSync("git", ["show", "-s", `--format=${format}`, "HEAD"], {
          cwd: path.join(scheduler.root, "repo"),
          encoding: "utf8",
        }).trim();
      right = await scheduler.submit({
        class: "fast",
        command,
        checkout: "repo",
        commit: head("%H"),
        tree: head("%T"),
        staged: ["w1-host"],
      });
    },
  });
  return { ...wrong, right };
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

async function nodeChecked(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const repo = committedRepo(scheduler.root, {
    ".node-version": `${process.versions.node}\n`,
  });
  const bin = path.join(scheduler.root, "old-node");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "node"), "#!/bin/sh\necho 20.10.0\n", {
    mode: 0o755,
  });
  const outputs: Array<string> = [];
  for (const env of [[], ["--env", `PATH=${bin}:/usr/bin:/bin`]]) {
    const run = scheduler.run(
      ["--here", ...env, "--", "sh", "-c", "echo ran"],
      { CWD: repo },
    );
    outputs.push(`${await run.done} ${run.output()}`);
  }
  scheduler.stop();
  return outputs;
}

const TIERS = { gate: 0, fast: 5, device: 5, background: 10 };

function tiersFrom(base: number, isClamped = true): Record<string, number> {
  return Object.fromEntries(
    Object.entries(TIERS).map(([klass, tier]) => [
      klass,
      isClamped ? Math.min(19, base + tier) - base : tier,
    ]),
  );
}

async function nicenessByClass(
  plant: string,
  start: number | null = null,
): Promise<{ base: number; relative: Record<string, number> }> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1", { memory: 8000, slots: 4 });
  if (start != null && worker.pid != null) {
    const listed = spawnSync("ps", ["-A", "-o", "pid=,ppid="], {
      encoding: "utf8",
    }).stdout.split("\n");
    const children: Array<number> = [];
    for (const line of listed) {
      const [pid, parent] = line.trim().split(/\s+/).map(Number);
      if (pid != null && parent === worker.pid) children.push(pid);
    }
    for (const pid of [worker.pid, ...children])
      os.setPriority(pid, Math.max(start, os.getPriority(pid)));
  }
  const niceness: Record<string, number> = {};
  for (const klass of ["gate", "fast", "device", "background"]) {
    const run = scheduler.run(
      ["--class", klass, "--", "sh", "-c", "echo nice=$(ps -o nice= -p $$)"],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    await within(run, 10_000);
    niceness[klass] = Number(/nice=\s*(-?\d+)/.exec(run.output())?.[1]);
  }
  scheduler.stop();
  const base = niceness.gate ?? 0;
  return {
    base,
    relative: Object.fromEntries(
      Object.entries(niceness).map(([klass, value]) => [klass, value - base]),
    ),
  };
}

async function submittedBeforeWorkers(
  plant: string,
): Promise<{ exit: number; output: string }> {
  const scheduler = await cluster(plant);
  const repo = committedRepo(scheduler.root);
  const run = scheduler.run(
    ["--dim", "pool=test", "--checkout", "repo", "--", "sh", "-c", "echo ran"],
    { CWD: repo },
  );
  await delay(1000);
  await scheduler.worker("w1");
  const exit = await run.done;
  scheduler.stop();
  return { exit, output: run.output() };
}

function cancelAs(
  env: Record<string, string>,
  agent: string,
  id: number,
): { code: number; output: string } {
  try {
    const output = execFileSync(
      process.execPath,
      [
        path.join(here, "cli.ts"),
        "cancel",
        String(id),
        "--reason",
        "superseded",
      ],
      {
        env: { ...env, NATIVIUM_AGENT: agent },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    return { code: 0, output };
  } catch (error) {
    const { status, stderr } = error as { status: number; stderr: string };
    return { code: status, output: stderr };
  }
}

async function canceling(
  plant: string,
): Promise<{
  refused: number;
  running: number | null;
  isLeft: boolean;
  queued: number | null;
  output: string;
  by: Array<string>;
}> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const pidFile = path.join(scheduler.root, "held.pid");
  const held = scheduler.run(
    ["--", "sh", "-c", `echo $$ > ${pidFile}; exec sleep 60`],
    { NATIVIUM_AGENT: "speed" },
  );
  const waiting = scheduler.run(["--dim", "pool=none", "--", "echo", "never"], {
    NATIVIUM_AGENT: "speed",
  });
  const idOf = (output: string): number =>
    Number(/scheduler: job (\d+)/.exec(output)?.[1] ?? 0);
  await reached(
    () =>
      existsSync(pidFile) &&
      idOf(held.output()) > 0 &&
      idOf(waiting.output()) > 0,
    10_000,
    () => held.output() + waiting.output(),
  );
  const pid = Number(readFileSync(pidFile, "utf8"));
  const refused = cancelAs(scheduler.env, "devx", idOf(held.output())).code;
  cancelAs(scheduler.env, "speed", idOf(held.output()));
  cancelAs(scheduler.env, "speed", idOf(waiting.output()));
  const running = await mayRunOut(
    "the control that only records a cancel leaves the running job alone",
    within(held, 5000),
  );
  const queued = await mayRunOut(
    "the control that only records a cancel leaves the queued job alone",
    within(waiting, 5000),
  );
  const isLeft = isAlive(pid);
  held.child.kill("SIGKILL");
  waiting.child.kill("SIGKILL");
  scheduler.stop();
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"), {
    readOnly: true,
  });
  const by = (
    db
      .prepare(
        "SELECT json_extract(spec, '$.canceled.by') AS by FROM jobs WHERE json_extract(spec, '$.canceled') IS NOT NULL ORDER BY id",
      )
      .all() as Array<{ by: string }>
  ).map((row) => row.by);
  db.close();
  return {
    refused,
    running,
    isLeft,
    queued,
    output: held.output() + waiting.output(),
    by,
  };
}

async function tmpdirs(
  plant: string,
): Promise<Array<{ output: string; isGone: boolean }>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const runs = [0, 1].map(() =>
    scheduler.run([
      "--",
      "sh",
      "-c",
      'echo "tmp=$TMPDIR"; touch "$TMPDIR/probe" && echo wrote',
    ]),
  );
  await Promise.all(runs.map(async (run) => within(run, 20_000)));
  const dirs = runs.map((run) => /^tmp=(.*)$/m.exec(run.output())?.[1] ?? "");
  await reached(
    () => dirs.every((dir) => dir === "" || !existsSync(dir)),
    10_000,
    () => scheduler.status(),
  );
  scheduler.stop();
  return runs.map((run, index) => ({
    output: run.output(),
    isGone: dirs[index] !== "" && !existsSync(dirs[index] ?? ""),
  }));
}

const SOCKET = "/org.chromium.Chromium.XXXXXX/SingletonSocket";

async function jobEnvs(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  const values: Array<string> = [];
  const setups: Array<[Record<string, string>, number]> = [
    [{ LANG: "C" }, 2],
    [{ LANG: "en_US.UTF-8" }, 1],
    [
      {
        LANG: "C",
        NATIVIUM_SCHEDULER_PLANT: [plant, "long-tmpdir"]
          .filter(Boolean)
          .join(","),
      },
      1,
    ],
    [
      {
        LANG: "C",
        NATIVIUM_SCHEDULER_PLANT: [plant, "no-gate-priority"]
          .filter(Boolean)
          .join(","),
      },
      1,
    ],
  ];
  for (const [env, jobs] of setups) {
    const worker = await scheduler.worker("w1", { env });
    for (let round = 0; round < jobs; round++) {
      const run = scheduler.run([
        "--",
        "sh",
        "-c",
        'echo "env=$NATIVIUM_JOB_ENV"',
      ]);
      await within(run, 20_000);
      values.push(/^env=(.*)$/m.exec(run.output())?.[1] ?? "");
    }
    worker.kill("SIGTERM");
    await reached(
      () => worker.exitCode != null || worker.signalCode != null,
      10_000,
      () => scheduler.status(),
    );
  }
  scheduler.stop();
  return values;
}

async function classEnvs(plant: string): Promise<Array<string>> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const values: Array<string> = [];
  for (const klass of ["gate", "background"]) {
    const run = scheduler.run(
      [
        "--class",
        klass,
        "--",
        "sh",
        "-c",
        'echo "env=$NATIVIUM_JOB_ENV class=$NATIVIUM_SCHEDULER_CLASS"',
      ],
      { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
    );
    await within(run, 20_000);
    values.push(/^env=(\S*) class=/m.exec(run.output())?.[1] ?? "");
  }
  scheduler.stop();
  return values;
}

async function longestTmpdir(
  plant: string,
): Promise<{ id: number; tmp: string; output: string; stray: boolean }> {
  const scheduler = await cluster(plant);
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"));
  db.prepare(
    "INSERT INTO jobs (id, spec, state, submitted) VALUES (?, '{}', 'done', 0)",
  ).run(Number.MAX_SAFE_INTEGER - 100);
  db.close();
  const prefix = `nvj-${createHash("sha256")
    .update(path.join(scheduler.root, "w1", "jobs"))
    .digest("hex")
    .slice(0, 6)}-`;
  const stray = path.join(
    process.platform === "darwin" ? "/private/tmp" : "/var/tmp",
    `${prefix}1-1`,
  );
  mkdirSync(stray, { recursive: true });
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--",
    "sh",
    "-c",
    'echo "tmp=$TMPDIR"; ls -ld "$TMPDIR"; touch "$TMPDIR/probe" && echo wrote',
  ]);
  await within(run, 20_000);
  const tmp = /^tmp=(.*)$/m.exec(run.output())?.[1] ?? "";
  await reached(
    () => tmp === "" || !existsSync(tmp),
    10_000,
    () => scheduler.status(),
  );
  scheduler.stop();
  const isStray = existsSync(stray);
  rmSync(stray, { recursive: true, force: true });
  return {
    id: Number(/scheduler: job (\d+)/.exec(run.output())?.[1]),
    tmp: existsSync(tmp) ? "" : tmp,
    output: run.output(),
    stray: isStray,
  };
}

async function fitEnvs(
  plant: string,
): Promise<Array<{ fit: string; env: string; keys: string }>> {
  const scheduler = await cluster(plant);
  const db = new DatabaseSync(path.join(scheduler.root, "state", "ledger.db"), {
    timeout: 10_000,
  });
  const insert = db.prepare(
    "INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, given, used) VALUES (?, 'done', 'w1', 0, 0, 1000, 0, ?, ?, ?)",
  );
  const sampled = (base: number, cost: number): void => {
    for (let index = 0; index < 20; index++) {
      const workers = index % 2 === 0 ? 4 : 8;
      insert.run(
        JSON.stringify({ class: "gate", label: "fast linux", memory: 9000 }),
        base + cost * workers,
        workers,
        workers,
      );
    }
  };
  const root = path.join(here, "..", "..");
  const probe = `const t = await import(${JSON.stringify(path.join(here, "..", "test-environment.ts"))}); t.restrictEnvironment(${JSON.stringify(root)}); console.log("keys=" + JSON.stringify(t.declaredLines(${JSON.stringify(root)})));`;
  const results: Array<{
    fit: string;
    env: string;
    keys: string;
    output: string;
  }> = [];
  for (const [base, cost] of [
    [2000, 500],
    [3000, 700],
  ] as const) {
    sampled(base, cost);
    const worker = await scheduler.worker("w1", { parts: "fast linux=9000" });
    const run = scheduler.run([
      "--label",
      "fast linux",
      "--",
      "sh",
      "-c",
      `echo "fit=$NATIVIUM_JOB_FIT"; echo "env=$NATIVIUM_JOB_ENV"; ${JSON.stringify(process.execPath)} --input-type=module -e '${probe}' 2>&1`,
    ]);
    await within(run, 20_000);
    worker.kill("SIGKILL");
    await new Promise((resolve) => {
      worker.on("exit", resolve);
    });
    const field = (name: string): string =>
      new RegExp(`^${name}=(.*)$`, "m").exec(run.output())?.[1] ?? "";
    results.push({
      fit: field("fit"),
      env: field("env"),
      keys: field("keys"),
      output: run.output(),
    });
  }
  db.close();
  scheduler.stop();
  return results;
}

describe("the scheduler", () => {
  it("gives two jobs that differ only in the fit the scheduler hands them in NATIVIUM_JOB_FIT the same NATIVIUM_JOB_ENV and the same test cache keys, since the fit moves with every gate's samples, and the control that hashes the fit into NATIVIUM_JOB_ENV changes both", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      fitEnvs(""),
      fitEnvs("fit-in-job-env"),
    ]);
    for (const result of [...kept, ...planted]) {
      const shown = JSON.stringify(result);
      expect(result.fit, shown).toMatch(/^base=\d+ worker=\d+$/);
      expect(result.env, shown).toMatch(/^[0-9a-f]{16}$/);
      expect(result.keys, shown).toContain("NATIVIUM_JOB_ENV");
    }
    const [first, second] = kept;
    expect(second?.fit).not.toBe(first?.fit);
    expect(second?.env).toBe(first?.env);
    expect(second?.keys).toBe(first?.keys);
    expect(planted[1]?.fit).not.toBe(planted[0]?.fit);
    expect(planted[1]?.env).not.toBe(planted[0]?.env);
    expect(planted[1]?.keys).not.toBe(planted[0]?.keys);
  });

  it("gives every job the same 16-hex NATIVIUM_JOB_ENV for the same job setup whatever its id, hashed from the job's effective environment with its per-job values normalized beside the setup record the worker applies, so a variable the worker passes on, a new TMPDIR scheme, or a new class tier changes it, and the controls that add the job id, hash only the setup record, and hash a constant for the record each miss a change", async ({
    expect,
  }) => {
    const [kept, perJob, sourced, fixed] = await Promise.all([
      jobEnvs(""),
      jobEnvs("job-env-per-job"),
      jobEnvs("job-env-sources"),
      jobEnvs("job-env-fixed"),
    ]);
    for (const values of [kept, perJob, sourced, fixed])
      for (const value of values) expect(value).toMatch(/^[0-9a-f]{16}$/);
    expect(kept[1]).toBe(kept[0]);
    expect(kept[2]).not.toBe(kept[0]);
    expect(kept[3]).not.toBe(kept[0]);
    expect(kept[4]).not.toBe(kept[0]);
    expect(perJob[1]).not.toBe(perJob[0]);
    expect(sourced[2]).toBe(sourced[0]);
    expect(fixed[3]).toBe(fixed[0]);
    expect(fixed[4]).toBe(fixed[0]);
  });
  it("gives a gate job and an agent job on one worker the same NATIVIUM_JOB_ENV, since their class reaches no test (test-cache drops NATIVIUM_SCHEDULER_CLASS with every variable tools/test-environment.json neither declares nor passes), so an agent's fast part reuses what a gate just passed on the same keys, and the control that keeps the class in the hash gives them different ones", async ({
    expect,
  }) => {
    const { declared, passed } = declarationOf(
      path.join(import.meta.dirname, ".."),
    );
    for (const names of [declared, passed])
      expect(names.length).toBeGreaterThan(0);
    expect(
      [...declared, ...passed].filter((name) =>
        "NATIVIUM_SCHEDULER_CLASS".startsWith(name.replace(/\*$/, "")),
      ),
    ).toEqual([]);
    const [kept, planted] = await Promise.all([
      classEnvs(""),
      classEnvs("class-in-job-env"),
    ]);
    expect(kept[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(kept[1]).toBe(kept[0]);
    expect(planted[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(planted[1]).toMatch(/^[0-9a-f]{16}$/);
    expect(planted[1]).not.toBe(planted[0]);
  });
  it("gives a job with the longest id it can hold a short TMPDIR of its own, mode 0700 and removed after it, so a Chromium singleton socket under it stays under 100 bytes, within Linux's 108-byte and macOS's 104-byte socket paths, sweeps one a crash left behind when its worker starts, and the controls that put it in the job directory and skip the sweep go past 100 bytes and leave the stray", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      longestTmpdir(""),
      longestTmpdir("long-tmpdir,no-tmp-sweep"),
    ]);
    expect(kept.id).toBeGreaterThan(Number.MAX_SAFE_INTEGER - 100);
    expect(kept.output).toMatch(/^wrote$/m);
    expect(kept.output).toMatch(/^drwx------[.+@]? /m);
    expect(kept.tmp).not.toBe("");
    expect(Buffer.byteLength(kept.tmp + SOCKET)).toBeLessThan(100);
    expect(kept.stray).toBe(false);
    expect(planted.output).toMatch(/^wrote$/m);
    expect(Buffer.byteLength(planted.tmp + SOCKET)).toBeGreaterThanOrEqual(100);
    expect(planted.stray).toBe(true);
  });

  it("gives every job its own writable TMPDIR, removed after the job, and the control without one leaves TMPDIR unset", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      tmpdirs(""),
      tmpdirs("no-job-tmpdir"),
    ]);
    const [first, second] = kept.map(
      ({ output }) => /^tmp=(.*)$/m.exec(output)?.[1] ?? "",
    );
    expect(first).not.toBe("");
    expect(first).not.toBe(second);
    for (const { output, isGone } of kept) {
      expect(output).toMatch(/^wrote$/m);
      expect(isGone).toBe(true);
    }
    for (const { output } of planted) expect(output).toMatch(/^tmp=$/m);
  });

  it("cancels a job only for its submitting agent, ends a running one on its worker and removes a queued one, both exiting 125 with who canceled it in the ledger, and the controls that let anyone cancel and only record the cancel leave both jobs alone, and the one that drops the cancel's exit code ends the running job with its signal's", async ({
    expect,
  }) => {
    const [kept, planted, uncoded] = await Promise.all([
      canceling(""),
      canceling("cancel-anyone,cancel-no-stop"),
      canceling("cancel-exit"),
    ]);
    expect(uncoded.running, uncoded.output).toBe(143);
    expect(kept.refused, kept.output).toBe(2);
    expect(kept.running, kept.output).toBe(125);
    expect(kept.isLeft).toBe(false);
    expect(kept.queued, kept.output).toBe(125);
    expect(kept.output).toContain("canceled by speed");
    expect(kept.output).toContain("was canceled by its submitter");
    expect(kept.by).toEqual([
      `speed (${os.userInfo().username}@${os.hostname()})`,
      `speed (${os.userInfo().username}@${os.hostname()})`,
    ]);
    expect(planted.refused).toBe(0);
    expect(planted.running).toBeNull();
    expect(planted.isLeft).toBe(true);
    expect(planted.queued).toBeNull();
  });

  it("holds a job submitted right after the coordinator restarted, before any worker registered, until a worker registers, and the control without the wait fails it at once as infrastructure", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      submittedBeforeWorkers(""),
      submittedBeforeWorkers("no-reconnect-wait"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(
      /scheduler: the scheduler coordinator restarted \d+ s ago, and no worker with pool=test has registered since; waiting up to \d+ s for one/,
    );
    expect(kept.output).toMatch(/^ran$/m);
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toContain(
      "no online scheduler worker has pool=test: the coordinator restarted, and none registered within",
    );
  });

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
      expect(Number(/memory=(\d+)/.exec(output)?.[1])).toBe(
        Math.min(
          20_000,
          need(modelOf("full"), ceiling("full", os.availableParallelism())),
        ),
      );
      expect(given).toBeGreaterThanOrEqual(1);
      expect(given).toBeLessThanOrEqual(
        Math.max(2, os.availableParallelism() - 1),
      );
    }
  });

  it("refuses a job whose node on PATH isn't the version its checkout's .node-version pins with an infrastructure failure naming both, runs one whose node matches, and the control without the check runs the mismatched one", async ({
    expect,
  }) => {
    const [[matched, old], [, unchecked]] = await Promise.all([
      nodeChecked(""),
      nodeChecked("unchecked-node"),
    ]);
    expect(matched).toMatch(/^0 [\s\S]*\nran\n/);
    expect(old).toMatch(
      new RegExp(
        String.raw`^75 [\s\S]*infrastructure failure: node on PATH \(\S+/old-node/node\) is 20\.10\.0, but \.node-version pins ${process.versions.node.replaceAll(".", String.raw`\.`)}`,
      ),
    );
    expect(unchecked).toMatch(/^0 [\s\S]*\nran\n/);
  });
  it("runs agent jobs at lower CPU priority than gate parts in three tiers, fast and device jobs 5 below a gate part and background jobs 10 below, held at nice 19, so a fast job outranks a background job on the same host from a worker started at any nice, as a fast job's tests start at nice 5 or more, and the control without gate priority runs every class at the gate's, while the unclamped expectation fails from nice 12", async ({
    expect,
  }) => {
    const [kept, niced, planted] = await Promise.all([
      nicenessByClass(""),
      nicenessByClass("", 12),
      nicenessByClass("no-gate-priority"),
    ]);
    for (const { base } of [kept, niced, planted])
      expect(base).toSatisfy(Number.isInteger);
    expect(kept.relative).toEqual(tiersFrom(kept.base));
    expect(niced.base).toBeGreaterThanOrEqual(12);
    expect(niced.relative).toEqual(tiersFrom(niced.base));
    expect(niced.relative.fast).toBeLessThan(niced.relative.background ?? 0);
    expect(niced.relative).not.toEqual(tiersFrom(niced.base, false));
    expect(planted.relative).toEqual({
      gate: 0,
      fast: 0,
      device: 0,
      background: 0,
    });
  });
  it("runs a job with --here on a snapshot of the client's worktree in a checkout named for the worktree and the class, and the control that drops --here runs it outside any checkout", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      hereOutput(""),
      hereOutput("here"),
    ]);
    expect(kept).toMatch(/^repo-device\ncommitted$/m);
    expect(planted).toMatch(/^cat: file: No such file or directory$/m);
    expect(planted).not.toContain("committed");
  });

  it("runs a job that claims the gate class without the gate's credential in the background class, with a line saying so, and the control that trusts the claim runs it as a gate", async ({
    expect,
  }) => {
    const kept = await claimedGate("");
    expect(kept.output).toMatch(
      /job \d+ asked for the gate class without the gate's credential, so it runs in the background class/,
    );
    expect(kept.environment).toBe("class=background");
    const planted = await claimedGate("gate-identity");
    expect(planted.output).not.toContain("without the gate's credential");
    expect(planted.environment).toBe("class=gate");
  });

  it("refuses the fast class to a job that isn't one of pnpm fast's parts, naming the rule, while a pnpm fast part and a background job run in their classes, and the control that takes the claim runs it as fast", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      claimedFast(""),
      claimedFast("fast-by-claim"),
    ]);
    expect(kept.claimed).toContain(
      "only pnpm fast's own parts run in the fast class (node scripts/scheduler/cli.ts fast mac|linux|full)",
    );
    expect(kept.claimed).not.toContain("class=");
    expect(kept.part, kept.part).toContain("class=fast");
    expect(kept.plain).toContain("class=background");
    expect(planted.claimed).toContain("class=fast");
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
    await within(run, 10_000);
    scheduler.stop();
    expect(run.output()).toContain("memory=700\n");
  });

  it("refuses a job with an infrastructure failure naming the ledger when it can't write it", async ({
    expect,
  }) => {
    const scheduler = await cluster("ledger-full");
    await scheduler.worker("w1");
    const run = scheduler.run(["--", "echo", "x".repeat(60_000)]);
    expect(await within(run, 6000), run.output()).toBe(75);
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
    expect(planted.output).toMatch(/^ran$/m);
  });

  it("keeps a restarted worker's probed toolchain while its startup probes run, so a job submitted then waits for it and runs, and the control that registers the unprobed empty toolchain refuses the job as needing a toolchain the host lacks", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      toolchainDuringStartup(""),
      toolchainDuringStartup("unprobed-registration"),
    ]);
    expect(kept.output).toContain("worker: ready after");
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toContain("\nran\n");
    expect(planted.exit, planted.output).toBe(75);
    expect(planted.output).toContain(
      "w1-host has fake missing, and the job needs fake a",
    );
  }, 120_000);

  it("refuses a job on a worker whose Xcode or Rust isn't the one the job's checkout pins, naming both, runs it on a worker that has the pins, and the control that ignores pins runs it anyway", async ({
    expect,
  }) => {
    const drifted = "xcode=Xcode 26.0 Build version 17A1,rust=1.98.0";
    const [kept, matching, planted] = await Promise.all([
      pinnedToolchain("", drifted),
      pinnedToolchain(
        "",
        "xcode=Xcode 27.3 Build version 27C47,rust=1.99.1 stable",
      ),
      pinnedToolchain("toolchain-pins", drifted),
    ]);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toContain(
      "w1-host has xcode Xcode 26.0 Build version 17A1, rust 1.98.0, and the job needs xcode 27.3, rust 1.99.1",
    );
    for (const { exit, output } of [matching, planted]) {
      expect(exit, output).toBe(0);
      expect(output).toMatch(/^ran$/m);
    }
  });

  it("refuses to run on a checkout whose tree isn't the requested one, and the control without the check runs on it", async ({
    expect,
  }) => {
    const kept = await wrongTree("");
    expect(kept.exit, kept.log).toBe(75);
    expect(kept.log).toMatch(
      /the checkout on w1-host has tree \w+, not the requested 0{40}/,
    );
    expect(kept.right.exit, kept.right.log).toBe(0);
    expect(kept.right.log).toMatch(/^one$/m);
    const planted = await wrongTree("tree-check");
    expect(planted.exit, planted.log).toBe(0);
    expect(planted.log).toMatch(/^one$/m);
  });
  it("stays up at start beside a dead job's folder it can't remove, logging the folder and carrying on, and the control that lets the removal throw kills the worker at start", async ({
    expect,
  }) => {
    const kept = await restartedBeside("", heldFolder);
    expect(kept.isUp, kept.log).toBe(true);
    expect(kept.log).toMatch(/couldn't remove .*9999-1, so it stays/);
    const planted = await restartedBeside("cleanup-throws", heldFolder);
    expect(planted.log).toMatch(/Error: EACCES[:,].*9999-1/);
    expect(planted.isUp, planted.log).toBe(false);
  }, 60_000);
});
