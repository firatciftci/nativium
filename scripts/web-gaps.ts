import { spawnSync } from "cross-spawn";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { Area, Item, Snapshot } from "#oracle/gaps/shared";
import { PROBES } from "#oracle/gaps/areas";
import { chromiumSides } from "#oracle/gaps/chromium";
import { report } from "#oracle/gaps/report";
import {
  build,
  readSnapshot,
  root,
  serialize,
  snapshotFile,
  warned,
  warnedFile,
} from "#oracle/gaps/shared";

const sides = await chromiumSides(PROBES);
const areas = Object.keys(sides) as Array<Area>;
const handoff = path.join(
  root,
  ".oracle",
  "web-gaps",
  `plan-${process.pid}.json`,
);
mkdirSync(path.dirname(handoff), { recursive: true });
const plan: Partial<Record<Area, Array<Item>>> = {};
for (const area of areas) plan[area] = sides[area]?.items ?? [];
writeFileSync(handoff, JSON.stringify(plan));
const run = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "tools/oracle/test/web-gaps.test.ts"],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, NATIVIUM_WEB_GAPS: handoff },
  },
);
if (run.status !== 0) throw new Error("probing the core failed");
const core = JSON.parse(readFileSync(`${handoff}.core.json`, "utf8")) as Record<
  Area,
  Record<string, boolean | null>
>;
const out: Array<string> = [];
const snapshots: Array<Snapshot> = [];
for (const area of areas) {
  const side = sides[area];
  if (side == null) continue;
  const before = readSnapshot(area);
  const after = build(area, side, core[area]);
  writeFileSync(snapshotFile(area), serialize(after));
  snapshots.push(after);
  out.push(report(area, before, after));
}
writeFileSync(warnedFile, `${JSON.stringify(warned(snapshots), null, 2)}\n`);
process.stdout.write(`${out.join("\n\n")}\n`);
