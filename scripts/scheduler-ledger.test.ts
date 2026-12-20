import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

function inLedger(plant: string, body: string): unknown {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-ledger-"));
  const code = `
    const { Ledger } = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const ledger = new Ledger(${JSON.stringify(state)});
    const now = Date.now();
    ${body}`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  );
}

function measuredAfterNarrowing(plant: string): unknown {
  return inLedger(
    plant,
    `const insert = ledger.db.prepare("INSERT INTO jobs (spec, state, worker, submitted, started, ended, exit, peak, used) VALUES (?, 'done', 'w1', ?, ?, ?, 0, ?, ?)");
    const spec = JSON.stringify({ class: "fast", label: "fast mac", memory: 9000 });
    for (let index = 0; index < 6; index++) insert.run(spec, now, now, now + 1000, 9000, 8);
    for (let index = 0; index < 6; index++) insert.run(spec, now, now, now + 1000, 2000, 2);
    process.stdout.write(JSON.stringify(ledger.measured("fast", "fast mac")));`,
  );
}

function headIds(plant: string): unknown {
  return inLedger(
    plant,
    `process.stdout.write(JSON.stringify([ledger.queueHead("abc", "driver", now), ledger.queueHead("abc", "driver", now + 1)]));`,
  );
}

describe("the ledger", () => {
  it("measures a label at the worker count its latest run used, so peaks from wider runs don't size a narrower one, and the control that pools every worker count sizes it at the widest peak", ({
    expect,
  }) => {
    expect(measuredAfterNarrowing("")).toBe(2200);
    expect(measuredAfterNarrowing("any-workers")).toBe(9900);
  });

  it("queues a head once while it waits, so a second submission of the same head joins the first, and the control that queues duplicates gives it a second entry", ({
    expect,
  }) => {
    const [first, second] = headIds("") as Array<number>;
    expect(second).toBe(first);
    const [planted, duplicate] = headIds("duplicate-heads") as Array<number>;
    expect(duplicate).not.toBe(planted);
  });
});
