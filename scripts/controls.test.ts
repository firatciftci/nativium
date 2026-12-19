import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "..");
const made: Array<string> = [];

afterEach(() => {
  for (const folder of made.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-control-"));
  made.push(root);
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "tools"));
  for (const script of ["exclusions.ts", "entry-points.ts"])
    copyFileSync(
      path.join(repo, "scripts", script),
      path.join(root, "scripts", script),
    );
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  const all: Record<string, string> = {
    "package.json": JSON.stringify({
      imports: {},
      scripts: {
        exclusions: "node scripts/exclusions.ts",
        "entry-points": "node scripts/entry-points.ts",
      },
    }),
    "tools/exclusions.yaml": "[]\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

function check(
  root: string,
  script: string,
): { status: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(root, "scripts", script)],
    { cwd: root, encoding: "utf8", timeout: 60_000 },
  );
  return { status, output: `${stdout}${stderr}` };
}

const MARKER = ["it", "skip"].join(".");
const SKIPPED = `import { it } from "vitest";\n\n${MARKER}("is planted", () => {});\n`;

it("exclusions fails on a skipped test without an entry, and passes once it has one", () => {
  const planted = check(
    project({ "scripts/a.test.ts": SKIPPED }),
    "exclusions.ts",
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain(
    "scripts/a.test.ts:3: skip without an entry in tools/exclusions.yaml",
  );
  const listed = check(
    project({
      "scripts/a.test.ts": SKIPPED,
      "tools/exclusions.yaml": `- file: scripts/a.test.ts\n  match: ${MARKER}(\n  kind: skip\n  reason: Planted.\n  track: devx\n`,
    }),
    "exclusions.ts",
  );
  expect(listed.status, listed.output).toBe(0);
});

it("entry points fails on a script nothing names, and passes once a package script names it", () => {
  const planted = check(
    project({ "scripts/orphan.ts": "export {};\n" }),
    "entry-points.ts",
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("scripts/orphan.ts: no package script");
  const named = check(
    project({
      "scripts/orphan.ts": "export {};\n",
      "tools/run.json": '{ "run": "#scripts/orphan" }\n',
      "package.json": JSON.stringify({
        imports: { "#scripts/*": "./scripts/*.ts" },
        scripts: {
          exclusions: "node scripts/exclusions.ts",
          "entry-points": "node scripts/entry-points.ts",
        },
      }),
    }),
    "entry-points.ts",
  );
  expect(named.status, named.output).toBe(0);
});
