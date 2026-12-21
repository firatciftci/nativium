import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import {
  cluster,
  didHappen,
  here,
  reached,
  within,
} from "./scheduler-fixture.ts";

const install = path.join(here, "install.ts");

function restore(state: string, plant: string): void {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const { restoreLedger } = await import(process.argv[1]); restoreLedger(process.argv[2]);",
      install,
      state,
    ],
    { env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant } },
  );
}

function rolledBack(plant: string): {
  version: number;
  jobs: Array<string>;
  kept: Array<string>;
} {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-rollback-"));
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `const [ledger, install, state] = process.argv.slice(1);
      const { Ledger } = await import(ledger);
      const { backupLedger } = await import(install);
      const insert = (book, label, state) => book.db.prepare("INSERT INTO jobs (spec, state, submitted) VALUES (?, ?, 0)").run(JSON.stringify({ label }), state);
      let book = new Ledger(state);
      insert(book, "before", "queued");
      book.db.close();
      backupLedger(state);
      book = new Ledger(state);
      insert(book, "during the drain", "queued");
      book.db.exec("UPDATE jobs SET state = 'done', ended = 1 WHERE id = 1");
      book.db.exec("UPDATE jobs SET spec = json_set(spec, '$.label', 'migrated') WHERE id = 1; PRAGMA user_version = 99");
      book.db.close();`,
    path.join(here, "ledger.ts"),
    install,
    state,
  ]);
  restore(state, plant);
  const read = (name: string): Array<string> => {
    const file = path.join(state, name);
    if (!existsSync(file)) return [];
    const db = new DatabaseSync(file);
    const rows = db
      .prepare("SELECT json_extract(spec, '$.label') AS label, state FROM jobs")
      .all();
    db.close();
    return rows.map(({ label, state: at }) => `${String(label)} ${String(at)}`);
  };
  const db = new DatabaseSync(path.join(state, "ledger.db"));
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  db.close();
  return {
    version,
    jobs: read("ledger.db"),
    kept: read("ledger.db.rolled-back"),
  };
}

async function submittedDuringDrain(
  plant: string,
): Promise<{ exit: number | null; output: string; isListed: boolean }> {
  const scheduler = await cluster(plant);
  const state = path.join(scheduler.root, "state");
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    "const { backupLedger } = await import(process.argv[1]); backupLedger(process.argv[2]);",
    install,
    state,
  ]);
  const run = scheduler.run([
    "--dim",
    "pool=later",
    "--",
    "sh",
    "-c",
    "echo survived-$((1 + 1))",
  ]);
  if (
    !(await didHappen(
      () => run.output().includes("scheduler: waiting"),
      30_000,
    ))
  )
    throw new Error(`the job never queued during the drain: ${run.output()}`);
  await scheduler.restart(300, "SIGKILL", () => restore(state, plant));
  await scheduler.worker("w1", { dims: "pool=later" });
  const exit = await within(run, 45_000);
  const isListed = /^job 1 /m.test(scheduler.status());
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output(), isListed };
}

async function strangerAfterRollback(
  plant: string,
): Promise<{ exit: number | null; output: string; stranger: number }> {
  const scheduler = await cluster(plant);
  const state = path.join(scheduler.root, "state");
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    "const { backupLedger } = await import(process.argv[1]); backupLedger(process.argv[2]);",
    install,
    state,
  ]);
  const run = scheduler.run([
    "--dim",
    "pool=later",
    "--",
    "sh",
    "-c",
    "echo own-job",
  ]);
  await reached(
    () => run.output().includes("scheduler: waiting"),
    30_000,
    run.output,
  );
  const stranger = { id: 0 };
  await scheduler.restart(300, "SIGKILL", () => {
    restore(state, plant);
    stranger.id = Number(
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { Ledger } = await import(process.argv[1]);
            const spec = { label: "stranger", class: "background", dims: { pool: "later" }, devices: [], checkout: null, commit: null, tree: null, staged: null,
              toolchain: {}, limit: 600, memory: 100, workers: null, command: ["sh", "-c", "echo stranger-job"], env: {}, nice: 0, wait: 600,
              origin: null, fitted: true, skipped: [], token: "stranger" };
            process.stdout.write(String(new Ledger(process.argv[2]).submit(spec, Date.now())));`,
          path.join(here, "ledger.ts"),
          state,
        ],
        {
          encoding: "utf8",
          env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
        },
      ),
    );
  });
  if (plant.includes("job-token-ignored"))
    await scheduler.worker("w1", { dims: "pool=later" });
  const exit = await within(run, 30_000);
  run.child.kill("SIGKILL");
  scheduler.stop();
  return { exit, output: run.output(), stranger: stranger.id };
}

describe("a rolled-back deploy", () => {
  it("restores the backup with every job submitted or changed since carried over, leaving what the new bundle's migration rewrote behind and keeping the replaced ledger beside it; the controls that restore the backup as is or drop the replaced ledger lose them", ({
    expect,
  }) => {
    const kept = rolledBack("");
    expect(kept.version).not.toBe(99);
    expect(kept.jobs).toEqual(["before done", "during the drain queued"]);
    expect(kept.kept).toEqual(["migrated done", "during the drain queued"]);
    expect(rolledBack("restore-as-is").jobs).toEqual(["before queued"]);
    expect(rolledBack("rolled-back-ledger-dropped").kept).toEqual([]);
  });

  it("runs a job submitted during the drain once the rollback ends, and the control that restores the backup as is loses it, which its client reports at once, while the control that retries a gone job leaves its client waiting", async ({
    expect,
  }) => {
    const [kept, planted, retried] = await Promise.all([
      submittedDuringDrain(""),
      submittedDuringDrain("restore-as-is"),
      submittedDuringDrain("restore-as-is,gone-job-retried"),
    ]);
    expect(retried.exit, retried.output).toBe(75);
    expect(retried.output).toMatch(/while following job 1 \(.*HTTP 404/);
    expect(kept.isListed).toBe(true);
    expect(retried.isListed).toBe(false);
    expect(kept.exit).toBe(0);
    expect(kept.output).toContain("survived-2");
    expect(planted.exit).toBe(75);
    expect(planted.output).toMatch(
      /infrastructure failure: job 1 is gone from the scheduler coordinator's ledger/,
    );
  });

  it("never issues a job's id again after a rollback restores a ledger without it, so a client whose job is gone reports that, the control that numbers from the restored ledger hands its id to another client's job, which the submission token catches, and the control without the token check reports that job's result as its own", async ({
    expect,
  }) => {
    const [kept, reused, unchecked] = await Promise.all([
      strangerAfterRollback("restore-as-is"),
      strangerAfterRollback("restore-as-is,ids-in-ledger"),
      strangerAfterRollback("restore-as-is,ids-in-ledger,job-token-ignored"),
    ]);
    expect(kept.stranger).toBe(2);
    expect(kept.exit, kept.output).toBe(75);
    expect(kept.output).toMatch(
      /job 1 is gone from the scheduler coordinator's ledger/,
    );
    expect(reused.stranger).toBe(1);
    expect(reused.exit, reused.output).toBe(75);
    expect(reused.output).toMatch(
      /infrastructure failure: job 1 on the scheduler coordinator is another client's job/,
    );
    expect(unchecked.exit, unchecked.output).toBe(0);
    expect(unchecked.output).toMatch(/^stranger-job$/m);
  });
});
