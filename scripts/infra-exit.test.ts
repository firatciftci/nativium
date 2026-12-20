import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const script = path.join(import.meta.dirname, "infra-exit.ts");

function run(
  source: string,
  writes: Array<string> = [],
): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [
      script,
      ...writes.flatMap((folder) => ["--writes", folder]),
      "--",
      process.execPath,
      "-e",
      source,
    ],
    { encoding: "utf8" },
  );
  return { status: result.status, output: result.stdout + result.stderr };
}

it("exits 75 naming the full disk when the command fails on one, and keeps an ordinary failure and a pass as they were", () => {
  const full = run(
    `console.error("error: failed to build archive at \`/tmp/x.a\`: No space left on device (os error 28)"); process.exit(101)`,
  );
  expect(full.status).toBe(75);
  expect(full.output).toContain("No space left on device");
  expect(full.output).toMatch(
    /infrastructure failure: the disk that holds \S+ is full \(\d+\.\d MB free\)/,
  );
  const red = run(
    `console.error("error[E0308]: mismatched types"); process.exit(101)`,
  );
  expect(red.status).toBe(101);
  expect(red.output).toContain("mismatched types");
  expect(red.output).not.toContain("infrastructure failure");
  const green = run(`console.log("built")`);
  expect(green).toEqual({ status: 0, output: "built\n" });
});

it.runIf(process.platform === "darwin")(
  "names the fullest folder the command declares it writes, with that disk's free space, when it fills a real disk and prints the path apart from the error",
  { timeout: 60_000 },
  () => {
    const folder = realpathSync(
      mkdtempSync(path.join(os.tmpdir(), "nativium-full-")),
    );
    const image = path.join(folder, "small.dmg");
    const mount = path.join(folder, "mount");
    execFileSync("hdiutil", [
      "create",
      "-size",
      "5m",
      "-fs",
      "HFS+",
      "-volname",
      "full",
      "-quiet",
      image,
    ]);
    execFileSync("hdiutil", [
      "attach",
      "-nobrowse",
      "-noautoopen",
      "-quiet",
      "-mountpoint",
      mount,
      image,
    ]);
    try {
      const target = path.join(mount, "target", "debug", "deps");
      const full = run(
        `const fs = require("node:fs");
fs.mkdirSync(${JSON.stringify(target)}, { recursive: true });
const block = Buffer.alloc(1 << 20);
try {
  for (let index = 0; ; index++) fs.writeFileSync(${JSON.stringify(target)} + "/lib" + index + ".rlib", block);
} catch (error) {
  if (error.code !== "ENOSPC") throw error;
}
console.error("error: failed to write \`" + ${JSON.stringify(target)} + "/libcore.rlib\`");
console.error("");
console.error("Caused by:");
console.error("  No space left on device (os error 28)");
process.exit(101);`,
        [folder, os.tmpdir(), mount],
      );
      expect(full.status, full.output).toBe(75);
      const named = new RegExp(
        String.raw`infrastructure failure: the disk that holds ${mount} is full \((\d+\.\d) MB free\)`,
      ).exec(full.output);
      expect(named, full.output).not.toBeNull();
      expect(Number(named?.[1])).toBeLessThan(1);
    } finally {
      execFileSync("hdiutil", ["detach", "-force", "-quiet", mount]);
      rmSync(folder, { recursive: true, force: true });
    }
  },
);

it("runs each command of pnpm compile-hosts under it, declaring the folders it writes", () => {
  const { scripts } = JSON.parse(
    readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  const commands = scripts["compile-hosts"]?.split(" && ") ?? [];
  expect(commands.length).toBeGreaterThan(0);
  for (const command of commands)
    expect(command).toMatch(
      /^node scripts\/infra-exit\.ts (?:--writes \S+ )+-- /,
    );
});
