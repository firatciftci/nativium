import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { cache, project, repo } from "./test-cache-fixture.ts";

function reuse(plant: string): { reused: number; reasons: string } {
  const root = project();
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
  writeFileSync(
    path.join(root, "test/mounts.test.ts"),
    `import { mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { mountsUnder } from ${JSON.stringify(path.join(repo, "scripts/scheduler/mounts.ts"))};
it("finds nothing mounted under a job folder without mounts", () => {
  process.env.NATIVIUM_SCHEDULER_PLANT = ${JSON.stringify(plant)};
  const folder = mkdtempSync(path.join(os.tmpdir(), "mounts-"));
  mkdirSync(path.join(folder, "1-1", "tmp", "nested"), { recursive: true });
  expect(mountsUnder(folder)).toEqual([]);
});
`,
  );
  let second = { reused: -1, reasons: "" };
  for (const _ of [1, 2]) {
    const { status, output } = cache(root, store);
    expect(status, output).toBe(0);
    second = {
      reused: Number(/test cache: reused (\d+) of/.exec(output)?.[1] ?? -1),
      reasons: /^rerun because: (.*)$/m.exec(output)?.[1] ?? "",
    };
  }
  return second;
}

it(
  "lists the mount table only when a folder holds another device, so a scheduler test whose worker cleans folders with nothing mounted stays visible to the test cache and is reused, and the control that always lists the table leaves it rerunning",
  { timeout: 240_000 },
  () => {
    const kept = reuse("");
    expect(kept.reasons).not.toContain("no result yet");
    const planted = reuse("mount-table-always");
    expect(planted.reasons).toContain("no result yet (1)");
    expect(planted.reused).toBe(kept.reused - 1);
  },
);
