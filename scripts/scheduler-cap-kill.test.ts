import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { here } from "./scheduler-fixture.ts";

const KILLS: Array<[number, string, number]> = [
  [1855, "sn-ios a11y --control", 8369],
  [1857, "sn-ios paint --control", 8746],
  [1861, "sn-ios text --control", 8126],
];

function estimated(plant: string): Record<string, number> {
  const state = mkdtempSync(path.join(os.tmpdir(), "scheduler-cap-kill-"));
  const code = `
    const ledger = await import(${JSON.stringify(path.join(here, "ledger.ts"))});
    const book = new ledger.Ledger(${JSON.stringify(state)});
    const now = Date.now();
    const spec = (label) => ({ class: "device", label, dims: { os: "darwin" }, devices: ["sn-ios"], checkout: null, commit: null, tree: null, staged: null, toolchain: {}, limit: 1200, memory: 4500, command: ["true"], env: {}, nice: 0, wait: 1800 });
    const insert = book.db.prepare("INSERT INTO jobs (id, spec, state, worker, attempt, submitted, started, ended, exit, peak, granted, killed) VALUES (?, ?, 'done', 'karger', 1, ?, ?, ?, 75, ?, 4500, 1)");
    for (const [id, label, peak] of ${JSON.stringify(KILLS)}) insert.run(id, JSON.stringify(spec(label)), now, now, now + 60000, peak);
    for (const [, label] of ${JSON.stringify(KILLS)}) book.submit(spec(label), now + 120000);
    process.stdout.write(JSON.stringify(Object.fromEntries(book.live().map((job) => [job.label, job.memory]))));`;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      encoding: "utf8",
      env: { ...process.env, NATIVIUM_SCHEDULER_PLANT: plant },
    }),
  ) as Record<string, number>;
}

describe("a job its memory cap killed", () => {
  it("raises its label's next estimate to 1.1 times the kill's peak at once, past the cap, so devx's cold iOS a11y, paint, and text controls, killed on Karger at 8126 to 8746 MB against the 6750 MB cap of their 4500 MB request, aren't granted 4500 MB again until five runs are measured, and the control that counts the capped peak as an ordinary sample keeps them at 4500 MB", ({
    expect,
  }) => {
    const kept = estimated("");
    for (const [, label, peak] of KILLS) {
      expect(kept[label]).toBe(Math.ceil(peak * 1.1));
      expect(kept[label]).toBeGreaterThan(4500 * 1.5);
    }
    const planted = estimated("capped-peak-as-is");
    for (const [, label] of KILLS) expect(planted[label]).toBe(4500);
  });
});
