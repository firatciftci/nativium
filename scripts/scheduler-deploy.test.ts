import type { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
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
import { setTimeout as delay } from "node:timers/promises";
import { describe, it } from "vitest";
import { placed } from "./scheduler-arms-fixture.ts";
import {
  cluster,
  CREDENTIAL,
  guarded,
  here,
  made,
  mayRunOut,
  reached,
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

async function bundledWorkerRuns(plant: string): Promise<string> {
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir } = bundle(${JSON.stringify(path.join(here, "..", ".."))}, "HEAD"); process.stdout.write(dir);`;
  const dir = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  made.push(dir);
  try {
    const scheduler = await cluster("", {
      scripts: path.join(dir, "scripts", "scheduler"),
    });
    await scheduler.worker("bundled");
    const run = scheduler.run(["--", "sh", "-c", "echo ran from the bundle"]);
    await within(run, 20_000);
    return run.output();
  } catch (error) {
    return String(error);
  }
}

function bundledFiles(plant: string): Array<string> | string {
  const repo = mkdtempSync(path.join(os.tmpdir(), "scheduler-files-"));
  made.push(repo);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  };
  write("scripts/fast-plan.ts", "sizing\n");
  write("scripts/scheduler/worker.ts", "worker\n");
  write("scripts/scheduler/job-launcher.sh", "launcher\n");
  write("scripts/scheduler/worker.test.ts", "test\n");
  write("scripts/scheduler/nested/inner.ts", "inner\n");
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    ["commit", "-qm", "files"],
  ])
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: repo, stdio: "ignore" },
    );
  const code = `const { bundle } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { dir, files } = bundle(${JSON.stringify(repo)}, "HEAD"); process.stdout.write(JSON.stringify({ dir, files }));`;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", code],
    {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    },
  );
  if (result.status !== 0) return result.stderr;
  const { dir, files } = JSON.parse(result.stdout) as {
    dir: string;
    files: Array<string>;
  };
  made.push(dir);
  return files;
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

function installedInPrivateHome(plant: string, body: string): unknown {
  const home = mkdtempSync(path.join(os.tmpdir(), "scheduler-local-"));
  made.push(home);
  for (const dir of ["bin", "Library/LaunchAgents", ".cache/nativium"])
    mkdirSync(path.join(home, dir), { recursive: true });
  writeFileSync(
    path.join(home, "bin", "launchctl"),
    `#!/bin/sh
loaded="$HOME/\${2##*/}.loaded"
case "$1" in
print) [ -f "$loaded" ] ;;
bootout) rm -f "$loaded" ;;
bootstrap)
  loaded="$HOME/$(basename "$3" .plist)"
  cp "$3" "$loaded.loaded"
  cp "$HOME/.local/share/nativium/scheduler/scripts/scheduler/worker.ts" "$loaded.code" 2>/dev/null || true ;;
esac
`,
    { mode: 0o755 },
  );
  const code = `
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { coordinatorTarget, localTargets, rollBack } = await import(${JSON.stringify(path.join(here, "install.ts"))});
    const home = process.env.HOME;
    ${body}`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: home,
        PATH: `${path.join(home, "bin")}:${process.env.PATH ?? ""}`,
        NATIVIUM_SCHEDULER_PLANT: plant,
      },
    }),
  );
}

function localWorkers(plant: string): unknown {
  return installedInPrivateHome(
    plant,
    `const next = localTargets("next");
    const workers = localTargets("landed").map((target, index) => {
      const before = target.read();
      target.apply();
      const role = target.name.split("-").at(-1);
      const label = role === "gate" ? "gate-driver" : "build-worker";
      return {
        role,
        before,
        isCurrent: target.read() === target.wanted,
        isStaleNext: next[index].read() !== next[index].wanted,
        program: readFileSync(home + "/dev.nativium." + label + ".loaded", "utf8"),
      };
    });
    process.stdout.write(JSON.stringify(workers));`,
  );
}

function codeAfterRollback(plant: string): unknown {
  return installedInPrivateHome(
    plant,
    `const applied = (digest) => {
      const dir = home + "/" + digest;
      mkdirSync(dir + "/scripts/scheduler", { recursive: true });
      writeFileSync(dir + "/scripts/scheduler/worker.ts", digest);
      const targets = [coordinatorTarget({ dir, digest }), ...localTargets(digest)];
      for (const target of targets) target.stage();
      for (const target of targets) {
        target.save();
        target.apply();
      }
      return targets;
    };
    const running = () => ["scheduler", "gate-driver", "build-worker"].map((name) => readFileSync(home + "/dev.nativium." + name + ".code", "utf8"));
    const old = applied("old");
    const switched = applied("new");
    const during = running();
    rollBack(switched);
    process.stdout.write(JSON.stringify({ during, after: running(), isOld: old.every((target) => target.read() === target.wanted) }));`,
  );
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
  drainExit: number | null;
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
  await reached(
    () => first.output().includes("started\n"),
    10_000,
    first.output,
  );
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
  await reached(
    () => isExited || drained.includes("waits for job"),
    2000,
    () => scheduler.status(),
  );
  const second = scheduler.run(["--", "echo", "second"]);
  const drainedWith = await within(drainExit, 10_000);
  const isFinishedFirst = first.output().includes("finished\n");
  await scheduler.restart(300, "SIGTERM", () => {
    const db = new DatabaseSync(
      path.join(scheduler.root, "state", "ledger.db"),
    );
    db.exec(
      "DROP INDEX done_plan; ALTER TABLE jobs DROP COLUMN peak; ALTER TABLE jobs DROP COLUMN cpu; ALTER TABLE jobs DROP COLUMN load; ALTER TABLE jobs DROP COLUMN granted; ALTER TABLE jobs DROP COLUMN given; ALTER TABLE jobs DROP COLUMN preempted; ALTER TABLE jobs DROP COLUMN lost; ALTER TABLE jobs DROP COLUMN disk; ALTER TABLE jobs DROP COLUMN used; ALTER TABLE jobs DROP COLUMN plan; ALTER TABLE jobs DROP COLUMN killed; ALTER TABLE jobs DROP COLUMN queued; ALTER TABLE jobs DROP COLUMN live; ALTER TABLE jobs DROP COLUMN fence; ALTER TABLE workers DROP COLUMN free; ALTER TABLE workers DROP COLUMN total; DROP TABLE reclaims; PRAGMA user_version = 2;",
    );
    db.close();
  });
  const [firstExit, secondExit] = await Promise.all([
    within(first, 10_000),
    within(second, 10_000),
  ]);
  scheduler.stop();
  return {
    drainExit: drainedWith,
    drained,
    isFinishedFirst,
    first: { exit: firstExit, output: first.output() },
    second: { exit: secondExit, output: second.output() },
  };
}

const PAUSE_WHILE_IDLE = `import { subscribe } from "node:diagnostics_channel";
let isPaused = false;
subscribe("http.server.response.finish", ({ request }) => {
  if (isPaused || request.url !== "/drain") return;
  isPaused = true;
  setImmediate(() => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7000);
  });
});`;

async function drainedThroughFault(
  plant: string,
  isPaused: boolean,
): Promise<{ code: number; drained: string }> {
  const scheduler = await cluster(
    plant,
    isPaused ? { preload: PAUSE_WHILE_IDLE } : {},
  );
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--class",
    "background",
    "--",
    "sh",
    "-c",
    "echo started; sleep 10; echo finished",
  ]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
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
  const closed = new Promise<number>((resolve) => {
    drainer.on("close", (code) => {
      resolve(code ?? 1);
    });
  });
  await reached(
    () => drained.includes("the deploy waits for job"),
    10_000,
    () => drained,
  );
  const code = await within(closed, 30_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { code, drained };
}

async function drainedAroundLongJob(
  plant: string,
): Promise<{
  drainExit: number | null;
  seconds: number;
  drained: string;
  exit: number | null;
  output: string;
}> {
  const scheduler = await cluster(plant);
  const worker = await scheduler.worker("w1");
  const run = scheduler.run([
    "--class",
    "background",
    "--limit",
    "3600",
    "--",
    "sh",
    "-c",
    "echo started; sleep 14; echo finished",
  ]);
  await reached(() => run.output().includes("started\n"), 10_000, run.output);
  const started = performance.now();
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
  const drainExit = await within(
    new Promise<number>((resolve) => {
      drainer.on("close", (code) => {
        resolve(code ?? 1);
      });
    }),
    30_000,
  );
  const seconds = (performance.now() - started) / 1000;
  worker.kill("SIGTERM");
  await delay(500);
  await scheduler.worker("w1");
  const exit = await within(run, 30_000);
  scheduler.stop();
  return { drainExit, seconds, drained, exit, output: run.output() };
}

const CONVERGE = [
  'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
  'import path from "node:path";',
  "const [install, dir] = process.argv.slice(1);",
  "const { converge } = await import(install);",
  "const pause = new Int32Array(new SharedArrayBuffer(4));",
  "const file = (name) => path.join(dir, name);",
  'const target = (name, apply) => ({ name, wanted: "new", read: () => readFileSync(file(name), "utf8"), stage: () => {}, save: () => {}, restore: () => {}, apply: () => { apply(); writeFileSync(file(name), "new"); } });',
  'const coordinator = target("coordinator", () => { writeFileSync(file("restart"), ""); while (!existsSync(file("restarted"))) Atomics.wait(pause, 0, 0, 50); });',
  "const slow = (name) => target(name, () => Atomics.wait(pause, 0, 0, 600));",
  'await converge([coordinator, slow("gate"), slow("karger"), slow("muktedir")], "new");',
].join(" ");

async function convergedBeforeAdmit(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const dir = path.join(scheduler.root, "hosts");
  mkdirSync(dir);
  const names = ["coordinator", "gate", "karger", "muktedir"];
  for (const name of names) writeFileSync(path.join(dir, name), "old");
  const deployer = guarded(
    ["--input-type=module", "-e", CONVERGE, path.join(here, "install.ts"), dir],
    {
      env: { ...scheduler.env, NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let said = "";
  deployer.stderr?.on("data", (data: Buffer) => {
    said += data.toString();
  });
  const done = new Promise<number>((resolve) => {
    deployer.on("exit", (code) => resolve(code ?? 1));
  });
  await reached(
    () => existsSync(path.join(dir, "restart")),
    10_000,
    () => scheduler.status(),
  );
  const seen = path.join(scheduler.root, "seen");
  const job = scheduler.run([
    "--",
    "sh",
    "-c",
    `cd ${dir} && for host in ${names.join(" ")}; do printf "%s=%s " $host $(cat $host); done > ${seen}`,
  ]);
  await placed(scheduler, [job]);
  await scheduler.restart(300, "SIGTERM");
  writeFileSync(path.join(dir, "restarted"), "");
  await within(done, 20_000);
  await within(job, 20_000);
  scheduler.stop();
  return existsSync(seen)
    ? readFileSync(seen, "utf8").trim()
    : `${job.output()}${said}`;
}

async function admittedAfterStaleDrain(
  plant: string,
): Promise<{ exit: number | null; output: string }> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const deployer = guarded(
    [
      "--input-type=module",
      "-e",
      `const { drain } = await import(${JSON.stringify(path.join(here, "install.ts"))}); await drain();`,
    ],
    { env: scheduler.env, stdio: ["ignore", "ignore", "ignore"] },
  );
  const drainExit = await new Promise<number | null>((resolve) => {
    deployer.on("exit", resolve);
  });
  if (drainExit !== 0)
    throw new Error(`the drain exited ${String(drainExit)}, not 0`);
  const job = scheduler.run(["--", "echo", "ran"]);
  const exit = await mayRunOut(
    "the control stays drained, so its job never starts",
    within(job, 20_000),
  );
  scheduler.stop();
  return { exit, output: job.output() };
}

async function harnessJobCoordinator(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const job = scheduler.run([
    "--",
    "sh",
    "-c",
    String.raw`printf "marker test=%s url=%s\n" "$NATIVIUM_SCHEDULER_TEST_RUN" "$NATIVIUM_SCHEDULER_URL"`,
  ]);
  await within(job, 20_000);
  scheduler.stop();
  const line = /^marker (.*)$/m.exec(job.output())?.[1] ?? job.output();
  return line.replace(scheduler.env.NATIVIUM_SCHEDULER_URL, "fixture");
}

function testSettings(plant: string): string {
  const home = mkdtempSync(path.join(os.tmpdir(), "scheduler-home-"));
  mkdirSync(path.join(home, ".config", "nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config", "nativium", "scheduler.json"),
    JSON.stringify({ url: "http://deployed.invalid", token: "deployed" }),
  );
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { settings } = await import(${JSON.stringify(path.join(here, "shared.ts"))}); try { console.log(settings().url); } catch { console.log("refused"); }`,
    ],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        NATIVIUM_SCHEDULER_TEST_RUN: "1",
        NATIVIUM_SCHEDULER_PLANT: plant,
      },
    },
  );
  rmSync(home, { recursive: true, force: true });
  return result.stdout.trim();
}

function liveLedgerOpens(plant: string, marker: string): string {
  const live = mkdtempSync(path.join(os.tmpdir(), "scheduler-live-"));
  const opened: Array<string> = [];
  for (const call of [
    `const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))}); new Ledger(process.env.NATIVIUM_TEST_LIVE_LEDGER).db.close();`,
    `const { backupLedger } = await import(${JSON.stringify(path.join(here, "install.ts"))}); backupLedger(process.env.NATIVIUM_TEST_LIVE_LEDGER);`,
    `const { restoreLedger } = await import(${JSON.stringify(path.join(here, "install.ts"))}); restoreLedger(process.env.NATIVIUM_TEST_LIVE_LEDGER);`,
    `const { refuseLiveLedger } = await import(${JSON.stringify(path.join(here, "shared.ts"))}); refuseLiveLedger(${JSON.stringify(path.join(os.userInfo().homedir, ".cache", "nativium", "scheduler"))});`,
  ]) {
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", call],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          NATIVIUM_TEST_LIVE_LEDGER: live,
          NATIVIUM_SCHEDULER_PLANT: plant,
          ...(marker !== "" && { [marker]: "1" }),
        },
      },
    );
    opened.push(
      result.status === 0
        ? "allowed"
        : result.stderr.includes("never opens the deployed scheduler's ledger")
          ? "refused"
          : result.stderr.slice(0, 300),
    );
  }
  rmSync(live, { recursive: true, force: true });
  return opened.join(" ");
}

async function selfDeploy(plant: string): Promise<string> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const gate = scheduler.run(
    [
      "--class",
      "gate",
      "--mem",
      "500",
      "--limit",
      "300",
      "--",
      "env",
      `NATIVIUM_SCHEDULER_PLANT=${plant}`,
      process.execPath,
      "--input-type=module",
      "-e",
      `const { drain } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const timer = setTimeout(() => { console.log("still waiting"); process.exit(1); }, 5000); await drain(); clearTimeout(timer); console.log("drained");`,
    ],
    { NATIVIUM_SCHEDULER_GATE_CREDENTIAL: CREDENTIAL },
  );
  await within(gate, 20_000);
  scheduler.stop();
  return (
    /^(?:drained|still waiting)$/m.exec(gate.output())?.[0] ?? gate.output()
  );
}

function resolvedRuntime(plant: string, isPinning: boolean): string {
  const bin = mkdtempSync(path.join(os.tmpdir(), "nv-runtime-"));
  const pinned = isPinning ? "$(cat .node-version)" : "24.21.0";
  writeFileSync(
    path.join(bin, "node"),
    `#!/bin/sh\necho /fake/js_runtime/node/${pinned}/bin/node\n`,
    { mode: 0o755 },
  );
  const code = `const { pinnedRuntime } = await import(${JSON.stringify(path.join(here, "install.ts"))}); const { execFileSync } = await import("node:child_process"); try { process.stdout.write(pinnedRuntime("26.15.1", (command) => execFileSync("/bin/sh", ["-c", command], { encoding: "utf8", env: { PATH: ${JSON.stringify(`${bin}:/usr/bin:/bin`)} } }))); } catch (error) { process.stdout.write(String(error)); }`;
  try {
    return execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    });
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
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

  it("starts a worker on the absolute path of the Node its checkout pins, resolved through the host's version manager, refuses a host whose node ignores the pin, naming both versions, and the control that starts it on whatever node the host resolves keeps the bare name", ({
    expect,
  }) => {
    expect(resolvedRuntime("", true)).toBe(
      "/fake/js_runtime/node/26.15.1/bin/node",
    );
    expect(resolvedRuntime("", false)).toMatch(
      /node there resolves to \/fake\/js_runtime\/node\/24\.21\.0\/bin\/node, not the pinned Node 26\.15\.1/,
    );
    expect(resolvedRuntime("unpinned-worker-runtime", true)).toBe("node");
  });

  it("loads every entry point of the deploy bundle install.ts builds, and the control whose bundle leaves out fast-plan.ts can't load the entry points that import it", ({
    expect,
  }) => {
    expect(bundleLoads("")).toEqual([]);
    const planted = bundleLoads("bundle-without-fast-plan");
    expect(planted.length).toBeGreaterThan(0);
    for (const failure of planted)
      expect(failure).toMatch(/^\w+\.ts: .*ERR_MODULE_NOT_FOUND/s);
  });

  it("starts the coordinator, a worker, and the client from the deploy bundle of this commit, so the worker reads job-launcher.sh beside its own module, connects, and runs a job, and the control whose bundle ships only TypeScript files leaves the worker failing at start", async ({
    expect,
  }) => {
    expect(await bundledWorkerRuns("")).toMatch(/^ran from the bundle$/m);
    const planted = await bundledWorkerRuns("bundle-scripts-only");
    expect(planted).toContain("didn't connect");
    expect(planted).toContain("job-launcher.sh");
  }, 120_000);

  it("bundles exactly the files of scripts/scheduler apart from tests, shell scripts included, with no empty name and no folder, and the control that lists folders and the empty name after the listing's last line fails to build the bundle", ({
    expect,
  }) => {
    expect(bundledFiles("")).toEqual([
      "scripts/fast-plan.ts",
      "scripts/scheduler/job-launcher.sh",
      "scripts/scheduler/worker.ts",
    ]);
    expect(bundledFiles("bundle-lists-trees")).toMatch(/EISDIR/);
  });

  it("deploys the scheduler from the landed commit, not from the checkout it runs in, and the control that deploys the checkout ships unlanded code", ({
    expect,
  }) => {
    expect(deployed("")).toBe("landed\n");
    expect(deployed("deploy-worktree")).toBe("unlanded\n");
  });

  it("installs and restarts both of this Mac's own workers, the gate's and the one that builds the hosts, and finds each stale once another bundle lands, while the control that leaves the build worker to be restarted by hand installs only the gate's", ({
    expect,
  }) => {
    const program = (role: string, args = ""): unknown =>
      expect.stringMatching(
        new RegExp(
          String.raw`/scheduler/scripts/scheduler/worker\.ts<.*--dims=os=darwin,host=[^,]+,role=${role}<.*${args}<string>--deployed<`,
        ),
      );
    const state = { before: "", isCurrent: true, isStaleNext: true };
    expect(localWorkers("")).toMatchObject([
      { role: "gate", ...state, program: program("gate") },
      {
        role: "build",
        ...state,
        program: program(
          "build",
          "--gate-parts=hosts=8000<.*--gate-optional=hosts<.*",
        ),
      },
    ]);
    expect(localWorkers("build-worker-by-hand")).toMatchObject([
      { role: "gate", ...state },
    ]);
  });

  it("restarts this Mac's workers on the old bundle in a rollback, since the old bundle goes back before they restart, and the control that restores in reverse leaves them on the new one", ({
    expect,
  }) => {
    const during = ["new", "new", "new"];
    expect(codeAfterRollback("")).toEqual({
      during,
      after: ["old", "old", "old"],
      isOld: true,
    });
    expect(codeAfterRollback("restored-in-reverse")).toEqual({
      during,
      after: ["old", "new", "new"],
      isOld: true,
    });
  });

  it("keeps a full ledger's own error when SQLite already rolled its transaction back, and the control masks it with a rollback outside a transaction", ({
    expect,
  }) => {
    expect(fullAppend("")).toBe("13 database or disk is full");
    expect(fullAppend("rollback")).toBe(
      "1 cannot rollback - no transaction is active",
    );
  });
  it("keeps draining through a coordinator restart until every host reads the new bundle, so the next job sees it on all of them, and the controls that admit after the coordinator switch or forget the drain on restart start it on the old bundle", async ({
    expect,
  }) => {
    const [kept, early, forgotten] = await Promise.all([
      convergedBeforeAdmit(""),
      convergedBeforeAdmit("admit-early"),
      convergedBeforeAdmit("drain-in-memory"),
    ]);
    expect(kept).toBe("coordinator=new gate=new karger=new muktedir=new");
    expect(early).toContain("=old");
    expect(forgotten).toContain("=old");
  });

  it("admits jobs again once the deploy that drained the scheduler is gone, and the control stays drained", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      admittedAfterStaleDrain(""),
      admittedAfterStaleDrain("stale-drain"),
    ]);
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(/^ran$/m);
    expect(planted.exit, planted.output).toBeNull();
    expect(planted.output).toContain("the scheduler is draining for a deploy");
    expect(planted.output).not.toMatch(/^ran$/m);
  });

  it("gives a test worker's jobs the test's own coordinator, and the control leaves them without one", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      harnessJobCoordinator(""),
      harnessJobCoordinator("harness-env"),
    ]);
    expect(kept).toMatch(/^test=\S+ url=fixture$/);
    expect(planted).toMatch(/^test=\S+ url=$/);
  });

  it("refuses the deployed scheduler's settings in a test run, and the control reads them", ({
    expect,
  }) => {
    expect(testSettings("")).toBe("refused");
    expect(testSettings("test-reads-settings")).toBe("http://deployed.invalid");
  });

  it("refuses the deployed scheduler's ledger to a ledger, a backup, and a restore in any test process, whichever of VITEST, the test runner's NATIVIUM_TEST_RUN, or a fixture's NATIVIUM_SCHEDULER_TEST_RUN marks it, still refusing the passwd home's ~/.cache/nativium/scheduler while NATIVIUM_TEST_LIVE_LEDGER names another folder, allows it outside a test, and the control allows it in a test", ({
    expect,
  }) => {
    for (const marker of [
      "VITEST",
      "NATIVIUM_TEST_RUN",
      "NATIVIUM_SCHEDULER_TEST_RUN",
    ])
      expect(liveLedgerOpens("", marker), marker).toBe(
        "refused refused refused refused",
      );
    expect(liveLedgerOpens("", "")).toBe("allowed allowed allowed allowed");
    expect(liveLedgerOpens("live-ledger-in-tests", "VITEST")).toBe(
      "allowed allowed allowed allowed",
    );
  });

  it("lets a deploy run from inside a gate job without waiting on that job, and the control waits on itself", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      selfDeploy(""),
      selfDeploy("no-self-exempt"),
    ]);
    expect(kept).toBe("drained");
    expect(planted).toBe("still waiting");
  });

  it("stops a deploy's drain at its 120 s bound and goes on around a job with an hour's limit, which survives the worker's restart and finishes, and the control that drains without a bound waits for the job to end", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      drainedAroundLongJob(""),
      drainedAroundLongJob("drain-unbounded"),
    ]);
    for (const { drainExit, drained } of [kept, planted]) {
      expect(drainExit, drained).toBe(0);
      expect(drained).toContain("the deploy waits for job 1");
    }
    expect(kept.seconds).toBeLessThan(11);
    expect(kept.drained).toMatch(
      /the deploy stopped waiting after 120 s and goes on around 1 running job, which its worker re-adopts after the restart: job 1 \(.*\) on w1/,
    );
    expect(kept.exit, kept.output).toBe(0);
    expect(kept.output).toMatch(/started\nfinished\n/);
    expect(planted.seconds).toBeGreaterThan(12);
  }, 90_000);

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
    for (const { drainExit, drained } of [kept, early, dropped])
      expect(drainExit, drained).toBe(0);
    expect(kept.isFinishedFirst, kept.first.output).toBe(true);
    expect(kept.first.exit, kept.first.output).toBe(0);
    expect(kept.first.output).toMatch(/started\nfinished\n/);
    expect(kept.second.exit, kept.second.output).toBe(0);
    expect(kept.second.output).toContain("second\n");
    expect(early.isFinishedFirst, early.drained).toBe(false);
    expect(dropped.second.exit, dropped.second.output).toBe(75);
    expect(dropped.second.output).toContain(
      "is gone from the scheduler coordinator's ledger",
    );
  });
});

describe("a deploy's drain", () => {
  it("rides out a connection reset and a coordinator paused past the server's idle timeout, retrying its idempotent calls within their timeouts and keeping connections alive longer than any pause, and the controls without the retry and with a 5 s keep-alive fail on the reset and the pause", async ({
    expect,
  }) => {
    const [reset, paused, resetFails, pausedFails] = await Promise.all([
      drainedThroughFault("reset-in-drain", false),
      drainedThroughFault("no-io-retry", true),
      drainedThroughFault("reset-in-drain,no-io-retry", false),
      drainedThroughFault("short-keep-alive,no-io-retry", true),
    ]);
    expect(reset.code, reset.drained).toBe(0);
    expect(paused.code, paused.drained).toBe(0);
    expect(resetFails.code).not.toBe(0);
    expect(resetFails.drained).toContain("fetch failed");
    expect(pausedFails.code).not.toBe(0);
    expect(pausedFails.drained).toContain("fetch failed");
  }, 90_000);
});
