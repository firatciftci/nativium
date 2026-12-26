import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";

const fixture = fileURLToPath(new URL("fixtures/chunk-maps", import.meta.url));
const bundler = fileURLToPath(
  new URL("fixtures/vm/bundle.ts", import.meta.url),
);
const PARTS = 20_000;

function positionOf(
  code: string,
  text: string,
): { line: number; column: number } {
  const lines = code.slice(0, code.indexOf(text)).split("\n");
  return { line: lines.length, column: lines.at(-1)?.length ?? 0 };
}

function change(
  app: string,
  file: string,
  edit: (code: string) => string,
): void {
  const changed = path.join(app, file);
  writeFileSync(changed, edit(readFileSync(changed, "utf8")));
}

async function build(
  heap: number,
  prepare: (app: string) => void,
  run: (app: string, bundle: string) => Promise<void> | void,
): Promise<void> {
  const scratch = path.join(import.meta.dirname, ".scratch");
  mkdirSync(scratch, { recursive: true });
  const folder = mkdtempSync(path.join(scratch, "chunk-maps-"));
  const app = path.join(folder, "app");
  try {
    cpSync(fixture, app, { recursive: true });
    prepare(app);
    await promisify(execFile)(process.execPath, [
      `--max-old-space-size=${heap}`,
      bundler,
      app,
      path.join(folder, "out"),
    ]);
    await run(app, path.join(folder, "out/native"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function messages(script: string): Promise<unknown> {
  const host = new HeadlessHost("http://localhost/", { script });
  try {
    await host.start();
    host.evaluate(
      'globalThis.thrown = []; const add = ({ message }) => thrown.push(message); try { fail(""); } catch (error) { add(error); } void failLater().catch(add);',
    );
    return await vi.waitFor(() => {
      const thrown: unknown = JSON.parse(
        String(host.evaluate("JSON.stringify(thrown)")),
      );
      expect(thrown).toHaveLength(2);
      return thrown;
    }, 10_000);
  } finally {
    host.close();
  }
}

it.for([
  ["without a base", "", ""],
  ["with a base", 'base: "/shop/", ', ""],
  ["with a top-level await in the entry", "", "await null;\n"],
] as const)(
  "maps an error in the entry, or in a lazy module, to its place in the source, %s",
  { timeout: 120_000 },
  async ([, config, start]) => {
    await build(
      4096,
      (app) => {
        change(app, "vite.config.ts", (code) =>
          code.replace("plugins:", () => `${config}plugins:`),
        );
        change(app, "main.js", (code) =>
          code.replace("Object.assign", () => `${start}Object.assign`),
        );
      },
      async (app, bundle) => {
        expect(await messages(path.join(bundle, "main.js"))).toEqual([
          "thrown in the entry",
          "thrown in a chunk",
        ]);
        const files = readdirSync(bundle, {
          recursive: true,
          encoding: "utf8",
        }).filter(
          (file) => file === "main.js" || /chunks.lazy-.*\.js$/.test(file),
        );
        expect(files).toHaveLength(start === "" ? 2 : 1);
        for (const [source, text] of [
          ["main.js", "thrown in the entry"],
          ["lazy.js", "thrown in a chunk"],
        ] as const) {
          const file = files.find((name) =>
            readFileSync(path.join(bundle, name), "utf8").includes(text),
          );
          const built = path.join(bundle, file ?? "");
          const map = new TraceMap(readFileSync(`${built}.map`, "utf8"));
          const found = originalPositionFor(
            map,
            positionOf(readFileSync(built, "utf8"), text),
          );
          const written = readFileSync(path.join(app, source), "utf8");
          expect(path.basename(found.source ?? "")).toBe(source);
          expect(found).toMatchObject(positionOf(written, `"${text}`));
        }
      },
    );
  },
);

it("builds a large chunk without holding a map entry for each of its characters", async () => {
  await build(
    700,
    (app) => {
      const large = Array.from(
        { length: PARTS },
        (_, index) =>
          `export function part${index}(list) {\n  const found = list.filter((item) => item.id === ${index});\n  return found.map((item) => ({ ...item, name: "part ${index} of the list", total: item.total + ${index} }));\n}`,
      );
      writeFileSync(path.join(app, "large.js"), large.join("\n"));
      writeFileSync(
        path.join(app, "main.js"),
        'import * as large from "./large.js";\nObject.assign(globalThis, { large });\n',
      );
    },
    (_, bundle) => {
      expect(readFileSync(path.join(bundle, "main.js"), "utf8")).toContain(
        `part ${PARTS - 1} of the list`,
      );
    },
  );
}, 300_000);

it("wraps a chunk of 24 MB with less than 500 MB of memory", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    path.join(fixture, "wrap.ts"),
  ]);
  const [size, memory] = JSON.parse(stdout) as [size: number, memory: number];
  expect(size).toBeGreaterThan(24_000_000);
  expect(memory).toBeLessThan(500);
}, 60_000);
