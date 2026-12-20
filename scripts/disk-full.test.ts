import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { cache, project, repo } from "./test-cache-fixture.ts";

const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-disk-full-"));
const volume = path.join(scratch, "volume");

beforeAll(() => {
  const image = path.join(scratch, "full.dmg");
  execFileSync("hdiutil", [
    "create",
    "-quiet",
    "-size",
    "4m",
    "-fs",
    "HFS+",
    "-volname",
    "full",
    image,
  ]);
  mkdirSync(volume);
  execFileSync("hdiutil", [
    "attach",
    "-quiet",
    "-nobrowse",
    "-mountpoint",
    volume,
    image,
  ]);
  mkdirSync(path.join(volume, "store"));
  for (const size of ["64k", "512"]) {
    try {
      execFileSync(
        "dd",
        [
          "if=/dev/zero",
          `of=${path.join(volume, `fill-${size}`)}`,
          `bs=${size}`,
        ],
        { stdio: "ignore" },
      );
    } catch {}
  }
});

afterAll(() => {
  execFileSync("hdiutil", ["detach", "-quiet", "-force", volume]);
  rmSync(scratch, { recursive: true, force: true });
});

it.runIf(process.platform === "darwin")(
  "names a full result store as an infrastructure failure and keeps the test results",
  { timeout: 150_000 },
  () => {
    const store = path.join(volume, "store");
    const { status, output } = cache(project(), store);
    expect(stripVTControlCharacters(output)).toMatch(/Tests +6 passed \(6\)/);
    expect(output).toMatch(
      new RegExp(
        String.raw`infrastructure failure: the disk that holds ${volume}\S* is full \(\d+\.\d MB free\)`,
      ),
    );
    expect(status, output).toBe(75);
  },
);

it.runIf(process.platform === "darwin")(
  "names a full temporary folder as an infrastructure failure when Chromium can't start",
  { timeout: 150_000 },
  () => {
    const root = project();
    writeFileSync(
      path.join(root, "setup.ts"),
      `export { default } from ${JSON.stringify(path.join(repo, "scripts/test-chromium.ts"))};\n`,
    );
    const started = performance.now();
    const { status, output } = cache(
      root,
      mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-")),
      { TMPDIR: volume },
    );
    expect(output).toMatch(
      new RegExp(
        String.raw`infrastructure failure: the disk that holds ${volume}\S* is full`,
      ),
    );
    expect(status, output).toBe(75);
    expect(performance.now() - started).toBeLessThan(60_000);
  },
);
