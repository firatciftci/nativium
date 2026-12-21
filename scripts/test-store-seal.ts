import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { afterAll, expect, it } from "vitest";
import { VITEST } from "./fast-steps.ts";
import { cache, project } from "./test-cache-fixture.ts";
import { framed, INNER } from "./test-outcome.ts";
import { SEALED } from "./test-sandbox.ts";
import { folderOf } from "./test-store.ts";

export const PLAIN = "test/plain.test.ts";
const made: Array<string> = [];

export function removeFolders(): void {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
}

export function folder(): string {
  const dir = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "nativium-outcome-")),
  );
  made.push(dir);
  return dir;
}

export function fixture(files: Record<string, string> = {}): string {
  const root = project();
  made.push(root);
  for (const [name, text] of Object.entries(files))
    writeFileSync(path.join(root, name), text);
  return root;
}

export function entriesOf(store: string, file: string): Array<string> {
  const at = folderOf(store, file);
  return existsSync(at)
    ? readdirSync(at)
        .filter((name) => name.endsWith(".json"))
        .map((name) => path.join(at, name))
    : [];
}

const FORGER = "test/forger.test.ts";
const VICTIM = "test/victim.test.ts";

function forger(target: string, report: string, isOwn: boolean): string {
  const forged = path.join(target, "forged");
  return `import { spawnSync } from "node:child_process";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
const codeOf = (write: () => void) => { try { write(); return "written"; } catch (error) { return (error as { code: string }).code; } };
it("writes the store", () => {
  const codes = [codeOf(() => { utimesSync(${JSON.stringify(target)}, new Date(), new Date()); })];
  const child = spawnSync("touch", [${JSON.stringify(target)}]).status;
  ${
    isOwn
      ? `codes.push(codeOf(() => { writeFileSync(${JSON.stringify(forged)}, ""); }), codeOf(() => { mkdirSync(${JSON.stringify(`${forged}-folder`)}); }));
  spawnSync("touch", [${JSON.stringify(`${forged}-child`)}]);`
      : ""
  }
  writeFileSync(${JSON.stringify(report)}, JSON.stringify({ codes, child }));
  expect(1).toBe(1);
});
`;
}

const HOLDS = `const fs = require("node:fs"); const holds = (identity) => { const held = []; for (let fd = 0; fd < 1024; fd++) try { const { dev, ino } = fs.fstatSync(fd); if (dev + ":" + ino === identity) held.push(fd); } catch {} return held; };`;

function pooled(pool: string, files: Record<string, string> = {}): string {
  const root = fixture(files);
  const config = path.join(root, "vitest.config.ts");
  writeFileSync(
    config,
    readFileSync(config, "utf8").replace(
      "  test: {",
      () => `  test: {\n    pool: ${JSON.stringify(pool)},`,
    ),
  );
  return root;
}

export function sealCases(): void {
  afterAll(removeFolders);

  const ANY = "any-pool,record-planted";

  it.each([
    ["threads", 1],
    ["vmThreads", 0],
  ])(
    "records nothing from a run whose tests share the process that runs vitest, in the %s pool, and says so, and the control any-pool drops that refusal and keeps %i record",
    { timeout: 120_000 },
    (pool, records) => {
      const root = pooled(pool);
      const store = folder();
      const run = cache(root, store);
      expect(run.status, run.output).toBe(0);
      const refusal = `test cache: recording nothing: the root project runs its tests in the ${pool} pool, and only the forks pool keeps the result pipe away from tests`;
      expect(run.output).toContain(refusal);
      expect(entriesOf(store, PLAIN)).toEqual([]);
      const planted = cache(root, store, { NATIVIUM_SCHEDULER_PLANT: ANY });
      expect(planted.status, planted.output).toBe(0);
      expect(planted.output).not.toContain(refusal);
      expect(entriesOf(store, PLAIN)).toHaveLength(records);
    },
  );

  it(
    "takes no result that a test forges in the threads pool, nor any whose names leave the store, and the controls any-pool and unchecked-names take them",
    { timeout: 120_000 },
    () => {
      const store = folder();
      const outside = path.join(folder(), "escaped.txt");
      const forgery = (names: Array<string>) =>
        framed({
          code: 137,
          fullPath: null,
          kept: names.map((name) => ({ file: VICTIM, name, text: "forged" })),
          used: [],
          unread: new Set(),
          upkeep: {
            root: "/",
            at: new Date().toISOString(),
            walls: new Map(),
            audited: new Set(),
            disagreements: new Map(),
            reused: 0,
          },
          recording: {
            isJob: false,
            passes: 1,
            recordable: 1,
            refusal: null,
            unhandled: 0,
          },
          summary: {
            reused: 0,
            audited: 0,
            disagreements: [],
            total: 1,
            passed: new Map(),
            reasons: new Map(),
            unrun: [],
            part: undefined,
            shuffle: null,
          },
          lines: "",
        });
      const message = path.join(folder(), "forged");
      const root = pooled("threads", {
        [FORGER]: `import { readFileSync, writeSync } from "node:fs";
import process from "node:process";
import { it } from "vitest";
it("forges", () => {
  try { writeSync(3, readFileSync(${JSON.stringify(message)})); } catch {}
  process.kill(process.pid, "SIGKILL");
});
`,
      });
      const forge = (names: Array<string>, plant?: string) => {
        writeFileSync(message, forgery(names));
        const run = cache(
          root,
          store,
          plant == null ? {} : { NATIVIUM_SCHEDULER_PLANT: plant },
        );
        expect(run.status, run.output).toBe(137);
        return run.output;
      };
      const entry = "0123456789abcdef01234567.json";
      expect(forge([entry])).toContain(
        "recording nothing: the root project runs its tests in the threads pool",
      );
      expect(entriesOf(store, VICTIM)).toEqual([]);
      forge([entry], ANY);
      expect(entriesOf(store, VICTIM)).toHaveLength(1);
      rmSync(folderOf(store, VICTIM), { recursive: true });
      const escape = path.relative(folderOf(store, VICTIM), outside);
      forge([entry, escape], ANY);
      expect(existsSync(outside)).toBe(false);
      expect(entriesOf(store, VICTIM)).toEqual([]);
      forge([entry, escape], `${ANY},unchecked-names`);
      expect(readFileSync(outside, "utf8")).toBe("forged");
    },
  );

  it.each([
    "a plain folder",
    "a link to a folder",
    "a folder that isn't there",
  ])(
    "fails a test file that writes the store when NATIVIUM_TEST_STORE names %s, naming the file and the path, still records the others, and the control unsealed-store lets it pass",
    { timeout: 120_000 },
    (kind) => {
      const real = folder();
      const store = {
        "a plain folder": real,
        "a link to a folder": path.join(folder(), "link"),
        "a folder that isn't there": path.join(real, "unborn"),
      }[kind];
      if (store == null) throw new Error(kind);
      if (kind === "a link to a folder") symlinkSync(real, store);
      const root = fixture();
      const report = path.join(root, "report.json");
      writeFileSync(path.join(root, FORGER), forger(store, report, true));
      const run = cache(root, store);
      const at = realpathSync(store);
      expect(run.status, run.output).toBe(1);
      for (const name of ["/forged", "/forged-folder"])
        expect(run.output).toContain(
          `${FORGER} wrote ${at}${name}, inside the test results store, which only the process outside the test sandbox writes`,
        );
      expect(entriesOf(store, PLAIN)).toHaveLength(1);
      expect(entriesOf(store, FORGER)).toEqual([]);
      const names = ["forged", "forged-folder", "forged-child"];
      const written = () =>
        names.filter((name) => existsSync(path.join(store, name)));
      if (process.env[SEALED] == null) {
        expect(written()).toEqual([]);
        expect(readFileSync(report, "utf8")).not.toContain("written");
      }
      for (const name of names)
        rmSync(path.join(store, name), { recursive: true, force: true });
      const planted = cache(root, store, {
        NATIVIUM_SCHEDULER_PLANT: "unsealed-store",
      });
      expect(planted.status, planted.output).toBe(0);
      expect(written()).toEqual(names);
    },
  );

  it(
    "denies the store of the run it is part of, or its own when it isn't part of one, to a test and to a child of it, while both can read it",
    { timeout: 120_000 },
    () => {
      const store = folder();
      const target = process.env[SEALED] ?? store;
      const root = fixture();
      const report = path.join(root, "report.json");
      writeFileSync(path.join(root, FORGER), forger(target, report, false));
      const { output } = cache(root, store);
      expect(existsSync(report), output).toBe(true);
      const { codes, child } = JSON.parse(readFileSync(report, "utf8")) as {
        codes: Array<string>;
        child: number;
      };
      expect(["EPERM", "EROFS"]).toContain(codes[0]);
      expect(child).toBe(1);
      expect(() => readdirSync(target)).not.toThrow();
    },
  );

  it(
    "keeps the pipe that carries the results to the process that runs vitest: neither a test's process nor a child of it holds it or the variable that names it, while a child that is handed the pipe on purpose is seen to hold it",
    { timeout: 120_000 },
    () => {
      expect(isMainThread).toBe(true);
      const root = fixture();
      const report = path.join(root, "report.json");
      writeFileSync(
        path.join(root, "holds.cjs"),
        `${HOLDS} module.exports = holds; if (require.main === module) console.log(JSON.stringify({ held: holds(process.argv[2]), named: process.env.${INNER} ?? null }));`,
      );
      writeFileSync(
        path.join(root, "setup.ts"),
        `import { spawnSync } from "node:child_process";
import { fstatSync } from "node:fs";
import process from "node:process";
import type { TestProject } from "vitest/node";
export default function setup({ provide }: TestProject): void {
  const { dev, ino } = fstatSync(3);
  const identity = \`\${dev}:\${ino}\`;
  const child = (stdio: Array<"pipe" | number>) => JSON.parse(spawnSync(process.execPath, ["holds.cjs", identity], { encoding: "utf8", stdio }).stdout);
  provide("greeting" as never, "hello" as never);
  provide("channel" as never, { identity, pid: process.pid, handed: child(["pipe", "pipe", "pipe", 3]), plain: child(["pipe", "pipe", "pipe"]) } as never);
}
`,
      );
      writeFileSync(
        path.join(root, "test/holds.test.ts"),
        `import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { expect, inject, it } from "vitest";
it("looks for the pipe", () => {
  const channel = inject("channel" as never) as { identity: string };
  const held = createRequire(import.meta.url)("../holds.cjs")(channel.identity);
  const child = JSON.parse(spawnSync(process.execPath, ["holds.cjs", channel.identity], { encoding: "utf8" }).stdout);
  writeFileSync(${JSON.stringify(report)}, JSON.stringify({ channel, isMainThread, pid: process.pid, held, named: process.env.${INNER} ?? null, child }));
  expect(1).toBe(1);
});
`,
      );
      const { status, output } = cache(
        root,
        folder(),
        {},
        { ...VITEST, args: [...VITEST.args, "test/holds.test.ts"] },
      );
      expect(status, output).toBe(0);
      const found = JSON.parse(readFileSync(report, "utf8")) as {
        channel: { pid: number; handed: unknown; plain: unknown };
        isMainThread: boolean;
        pid: number;
        held: Array<number>;
        named: string | null;
        child: unknown;
      };
      expect(found.channel.handed).toEqual({ held: [3], named: null });
      expect(found.channel.plain).toEqual({ held: [], named: null });
      expect(found.isMainThread).toBe(true);
      expect(found.pid).not.toBe(found.channel.pid);
      expect(found.held).toEqual([]);
      expect(found.named).toBeNull();
      expect(found.child).toEqual({ held: [], named: null });
    },
  );
}
