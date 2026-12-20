import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { cluster, didHappen, here } from "./scheduler-fixture.ts";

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
): Promise<{ exit: number; output: string }> {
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
  await didHappen(() => run.output().includes("scheduler: waiting"), 30_000);
  await scheduler.restart(300, "SIGKILL", () => restore(state, plant));
  await scheduler.worker("w1", { dims: "pool=later" });
  const exit = await run.done;
  scheduler.stop();
  return { exit, output: run.output() };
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

  it("runs a job submitted during the drain once the rollback ends, and the control that restores the backup as is loses it, which its client reports at once", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      submittedDuringDrain(""),
      submittedDuringDrain("restore-as-is"),
    ]);
    expect(kept.exit).toBe(0);
    expect(kept.output).toContain("survived-2");
    expect(planted.exit).toBe(75);
    expect(planted.output).toMatch(
      /infrastructure failure: job 1 is gone from the scheduler coordinator's ledger/,
    );
  });
});
