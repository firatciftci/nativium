import type { Plugin } from "esbuild-wasm";
import pngWasm from "@jsquash/png/codec/pkg/squoosh_png_bg.wasm?url";
import { decode, init as initDecode } from "@jsquash/png/decode.js";
import encode, { init as initEncode } from "@jsquash/png/encode.js";
import esbuildWasm from "esbuild-wasm/esbuild.wasm?url";
import * as esbuild from "esbuild-wasm/esm/browser.js";
import { createHighlighterCore } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import initSqlJs from "sql.js";
import sqlWasm from "sql.js/dist/sql-wasm.wasm?url";
import { ATOMICS_MODULE, atomicsProbe } from "./atomics.ts";

export type Load = (url: string) => Promise<ArrayBuffer>;

export const MODULES: Record<string, string> = {
  "esbuild-wasm": esbuildWasm,
  "sql.js": sqlWasm,
  "@jsquash/png": pngWasm,
};

export async function compute(load: Load, rows: number): Promise<unknown> {
  const SQL = await initSqlJs({ wasmBinary: await load(sqlWasm) });
  const db = new SQL.Database();
  const result = db.exec(
    `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < ${rows}) SELECT sum(x * x % 7), count(*) FROM c`,
  );
  db.close();
  return result;
}

const esbuildState: { ready?: Promise<void> } = {};

async function startEsbuild(load: Load): Promise<void> {
  const bytes = await load(esbuildWasm);
  await esbuild.initialize({
    wasmModule: await WebAssembly.compile(bytes),
    worker: false,
  });
}

const files: Plugin = {
  name: "files",
  setup(build) {
    const sources: Record<string, string> = {
      "/main.ts":
        "import { greet } from './greet';\nexport const message: string = greet('wasm');\n",
      "/greet.ts":
        'export const greet = (name: string): string => "hello, " + name;\n',
    };
    build.onResolve({ filter: /.*/ }, ({ path }) => ({
      path: path.startsWith("./") ? `/${path.slice(2)}.ts` : path,
      namespace: "files",
    }));
    build.onLoad({ filter: /.*/, namespace: "files" }, (args) => ({
      contents: sources[args.path] ?? "",
      loader: "ts",
    }));
  },
};

export const PACKAGES: Record<string, (load: Load) => Promise<unknown>> = {
  "sql.js": async (load) => {
    const SQL = await initSqlJs({ wasmBinary: await load(sqlWasm) });
    const db = new SQL.Database();
    db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL)");
    const insert = db.prepare("INSERT INTO t (name, score) VALUES (?, ?)");
    for (const row of [
      ["a", 1.5],
      ["ü", -2],
      ["日本", 1e10],
    ])
      insert.run(row);
    insert.free();
    const rows = db.exec(
      "SELECT id, name, score, length(name), upper(name), hex(name) FROM t ORDER BY score",
    );
    const bytes = db.export();
    db.close();
    const copy = new SQL.Database(bytes);
    const count = copy.exec("SELECT count(*), sum(score) FROM t");
    copy.close();
    return { rows, size: bytes.length, count };
  },
  "esbuild-wasm": async (load) => {
    esbuildState.ready ??= startEsbuild(load);
    await esbuildState.ready;
    const transformed = await esbuild.transform(
      "const x: number = 1;\nexport default <T,>(a: T): T | number => a ?? x;\n",
      { loader: "ts", format: "esm", target: "es2019" },
    );
    const built = await esbuild.build({
      entryPoints: ["/main.ts"],
      bundle: true,
      write: false,
      format: "esm",
      plugins: [files],
    });
    return {
      transformed: transformed.code,
      built: built.outputFiles.map((file) => file.text),
    };
  },
  shiki: async () => {
    const highlighter = await createHighlighterCore({
      themes: [import("shiki/themes/nord.mjs")],
      langs: [import("shiki/langs/typescript.mjs")],
      engine: createOnigurumaEngine(import("shiki/wasm")),
    });
    const html = highlighter.codeToHtml(
      "const a: Array<number> = [1, 2] // sum\nexport { a };",
      { lang: "typescript", theme: "nord" },
    );
    highlighter.dispose();
    return html;
  },
  "@jsquash/png": async (load) => {
    const module = await WebAssembly.compile(await load(pngWasm));
    await initDecode(module);
    await initEncode(module);
    const pixels = new Uint8ClampedArray(4 * 4 * 4);
    for (const [index] of pixels.entries()) pixels[index] = (index * 37) % 256;
    const png = await encode(new ImageData(pixels, 4, 4));
    const decoded = await decode(png);
    return {
      header: [...new Uint8Array(png, 0, 8)],
      size: png.byteLength,
      width: decoded.width,
      height: decoded.height,
      same: decoded.data.every((value, index) => value === pixels[index]),
    };
  },
};

export const ISOLATED: Record<string, (load: Load) => Promise<unknown>> = {
  threads: async () =>
    atomicsProbe({
      atomics: [...atob(ATOMICS_MODULE)].map(
        (char) => char.codePointAt(0) ?? 0,
      ),
    }),
};
