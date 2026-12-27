import type * as Build from "@nativium/core/internal/build";
import type { CallerTable } from "@nativium/core/internal/build";
import remapping from "@jridgewell/remapping";
import { decodedMappings, TraceMap } from "@jridgewell/trace-mapping";
import { CODE_IDS } from "@nativium/core/internal/build";
import {
  APP_FILES,
  CHUNK_FILES,
  nativeChunks,
} from "@nativium/vite/internal/chunks";
import { execFile, execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createContext, runInContext } from "node:vm";
import { build } from "vite";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { appStarts } from "#callers";
import { bundleApp, compile } from "nativium/internal/build";
import { hermesc, HERMESC_FLAGS } from "nativium/internal/engine";
import { cache, copyApp, env, holdWatchdog } from "./frameworks/release.ts";
import { hasVm, runOnVm } from "./frameworks/vm.ts";

type Line = [name: string | null, file: string, address: number];

const CHUNKS = "__nativium/chunks";
const TABLE = "__nativium/callers.js";
const CLI = fileURLToPath(new URL("..", import.meta.url));
const CORE = path.join(CLI, "../core");
const FIXTURES = path.join(CLI, "test/fixtures");
const HELD = path.join(CORE, "src/web/callback-realms.ts");
const ENGINE = /\/(?:core\/src|core-js|observable-polyfill)\//u;
const LINES = `export function lines() {
  const own = Error.prepareStackTrace;
  Error.prepareStackTrace = (_, sites) => sites;
  const sites = new Error("lines").stack;
  Error.prepareStackTrace = own;
  return sites.filter((site) => site.getFileName() != null).map((site) => [site.getFunctionName(), site.getFileName(), site.getBytecodeAddress()]);
}`;

const root = realpathSync.native(
  mkdtempSync(path.join(tmpdir(), "sn-callers-")),
);
const directories = [root];

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, Symbol.for(CODE_IDS));
});

afterAll(() => {
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
});

async function bundled(
  name: string,
  files: Record<string, string>,
  isMinified: boolean,
): Promise<string> {
  const app = path.join(root, name);
  for (const [file, code] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    writeFileSync(path.join(app, file), code);
  }
  const out = path.join(app, "out");
  await build({
    root: app,
    configFile: false,
    logLevel: "silent",
    plugins: [nativeChunks()],
    build: {
      outDir: out,
      minify: isMinified,
      sourcemap: true,
      modulePreload: false,
      rolldownOptions: {
        input: { main: path.join(app, "app/main.js") },
        treeshake: false,
        output: {
          format: "cjs",
          keepNames: true,
          entryFileNames: "[name].js",
          chunkFileNames: CHUNK_FILES,
        },
      },
    },
  });
  return out;
}

async function release(name: string, marker: string): Promise<string> {
  const out = await bundled(
    name,
    {
      "app/lines.js": LINES,
      "app/lazy.js": `export const lazy = "${marker}";`,
      "app/main.js": `import { held } from ${JSON.stringify(HELD)};
import { lines } from "./lines.js";
function appCallback() { return lines(); }
function appCaller(run) { return run(); }
if (globalThis.isLazy) import("./lazy.js");
print(JSON.stringify(appCaller(held(appCallback))));`,
    },
    true,
  );
  mkdirSync(path.join(out, "__nativium"), { recursive: true });
  writeFileSync(path.join(out, "__nativium/realm-runtime.js"), "");
  compile(out);
  return out;
}

async function start(
  table: string,
  code = table,
): Promise<typeof Build.compiledSide> {
  const native = {};
  const context = createContext({ __nativium: native });
  const chunks = readdirSync(path.join(code, CHUNKS))
    .filter((file) => file.endsWith(".js"))
    .map((file) => `${CHUNKS}/${file}`);
  runInContext(readFileSync(path.join(table, TABLE), "utf8"), context);
  for (const file of ["main.js", ...chunks])
    runInContext(
      readFileSync(path.join(code, file), "utf8").split("\n", 1)[0] ?? "",
      context,
    );
  vi.stubGlobal("__nativium", native);
  Object.defineProperty(globalThis, Symbol.for(CODE_IDS), {
    configurable: true,
    value: Reflect.get(context, Symbol.for(CODE_IDS)) as unknown,
  });
  vi.resetModules();
  const { compiledSide } = await import("@nativium/core/internal/build");
  return compiledSide;
}

function chunkOf(out: string): string {
  return `https://localhost/${CHUNKS}/${readdirSync(path.join(out, CHUNKS)).find((file) => file.endsWith(".js"))}`;
}

const first = await release("first", "first");
const second = await release("second", "second");

it("answers for a compiled file only with the table of the same build", async () => {
  const compiledSide = await start(first);
  expect(compiledSide("main.js", 0)).toBe("engine");
  expect(compiledSide("https://localhost/main.js", 0)).toBe("engine");
  expect(compiledSide(chunkOf(first), 0)).toBe("engine");
  expect(compiledSide("https://localhost/other.js", 0)).toBeNull();
  expect(compiledSide("https://localhost/__nativium/realm-runtime.js", 0)).toBe(
    "engine",
  );
  const mixedSide = await start(second, first);
  expect(mixedSide("main.js", 0)).toBeNull();
  expect(mixedSide(chunkOf(first), 0)).toBeNull();
  expect(mixedSide(chunkOf(second), 0)).toBeNull();
});

function slashed(file: string): string {
  return file.replaceAll("\\", "/");
}

async function sidesOf(
  bundle: string,
): Promise<Record<"app" | "engine", Array<string>>> {
  const text = readFileSync(path.join(bundle, TABLE), "utf8");
  const table = JSON.parse(
    text.slice(text.indexOf("= ") + 2, text.lastIndexOf(";")),
  ) as CallerTable;
  const app = new Set<string>();
  const engine = new Set<string>();
  for (const [script, [, starts] = ["", []]] of Object.entries(table)) {
    const map = `${path.join(bundle, script).replace(/\.js$/u, ".hbc")}.map`;
    const directory = path.dirname(map);
    const trace = new TraceMap(readFileSync(map, "utf8"));
    const segments = decodedMappings(trace)[0] ?? [];
    for (const [offset, source] of segments) {
      const file = source == null ? null : trace.sources[source];
      if (file == null) continue;
      const isApp = starts.filter((begin) => begin <= offset).length % 2 === 1;
      (isApp ? app : engine).add(slashed(path.resolve(directory, file)));
    }
  }
  return { app: [...app], engine: [...engine] };
}

async function expectSides(
  bundle: string,
  app: string,
  own: Array<string>,
  inlined: Array<string> = [],
): Promise<void> {
  const sides = await sidesOf(bundle);
  expect(sides.app).toEqual(
    expect.arrayContaining(own.map((file) => slashed(path.join(app, file)))),
  );
  expect(
    sides.app.filter(
      (file) =>
        ENGINE.test(file) && inlined.every((end) => !file.endsWith(end)),
    ),
  ).toEqual([]);
  expect(
    sides.engine.filter((file) => file.startsWith(`${slashed(app)}/`)),
  ).toEqual([]);
  for (const name of ["core/src", "core-js", "observable-polyfill"])
    expect(sides.engine.some((file) => file.includes(`/${name}/`))).toBe(true);
}

const POLYFILL = JSON.stringify(
  path.join(CORE, "node_modules/observable-polyfill/observable.js"),
);

it.each([
  ["an app without workers", null],
  ["an app with a worker", "postMessage(1);"],
  [
    "an app whose worker imports a package that the engine also uses",
    `import * as shared from ${POLYFILL}; postMessage(Object.keys(shared));`,
  ],
])(
  "counts every module that the engine bundles as the engine's, and the rest as the app's, in %s",
  async (name, worker) => {
    const app = path.join(root, name.replaceAll(" ", "-"));
    cpSync(path.join(FIXTURES, "frames"), app, { recursive: true });
    symlinkSync(path.join(CLI, "node_modules"), path.join(app, "node_modules"));
    if (worker != null) {
      writeFileSync(path.join(app, "src/worker.js"), worker);
      appendFileSync(
        path.join(app, "src/main.ts"),
        'new Worker(new URL("./worker.js", import.meta.url), { type: "module" });\n',
      );
    }
    const { bundle } = await bundleApp(app, { outDir: path.join(app, "out") });
    const files = readdirSync(path.join(bundle, "__nativium"), {
      recursive: true,
      encoding: "utf8",
    });
    expect(files.some((file) => /worker-\w+\.hbc$/u.test(file))).toBe(
      worker != null,
    );
    await expectSides(bundle, app, ["src/main.ts", "src/frame.ts"]);
  },
  180_000,
);

it("counts every module that the engine bundles as the engine's, and the rest as the app's, in a SvelteKit app", async () => {
  holdWatchdog(300_000);
  mkdirSync(cache, { recursive: true });
  const kit = mkdtempSync(path.join(cache, "callers-"));
  directories.push(kit);
  const app = path.join(kit, "app");
  copyApp(path.join(CLI, "../../frameworks/sveltekit"), app);
  const page = "src/routes/+page.svelte";
  appendFileSync(
    path.join(app, page),
    '\n<iframe title="framed" srcdoc="<p>framed</p>"></iframe>\n',
  );
  const out = path.join(kit, "out");
  await promisify(execFile)(
    process.execPath,
    [path.join(FIXTURES, "vm/bundle.ts"), app, out],
    { cwd: app, env, maxBuffer: 64 * 1024 * 1024 },
  );
  const bundle = path.join(out, "native");
  compile(bundle);
  await expectSides(
    bundle,
    app,
    [page],
    ["packages/core/src/dom/speculation.ts"],
  );
}, 300_000);

it.each([
  ["missing", null],
  ["empty", "[]"],
])(
  "fails a build with frames whose list of the app's files is %s",
  (name, list) => {
    const bundle = path.join(root, `list-${name}`);
    mkdirSync(path.join(bundle, "__nativium"), { recursive: true });
    writeFileSync(path.join(bundle, "main.js"), "globalThis.main = 1;\n");
    writeFileSync(path.join(bundle, "__nativium/realm-runtime.js"), "");
    if (list != null) writeFileSync(path.join(bundle, APP_FILES), list);
    expect(() => {
      compile(bundle);
    }).toThrow("app-files.json is missing or empty");
  },
);

(hasVm ? it : it.skip)(
  "tells an app's lines from the engine's in a release build",
  async () => {
    const printed = await runOnVm(path.join(first, "main.hbc"));
    const compiledSide = await start(first);
    const lines = JSON.parse(printed[0] ?? "") as Array<Line>;
    const sides = lines.map(([name, file, address]) => [
      name,
      compiledSide(`${path.basename(file, ".hbc")}.js`, address),
    ]);
    expect(sides.filter(([name]) => name != null && name !== "global")).toEqual(
      [
        ["lines", "app"],
        ["appCallback", "app"],
        ["run", "engine"],
        ["appCaller", "app"],
      ],
    );
    expect(sides.filter(([, side]) => side == null)).toEqual([]);
  },
);

(hasVm ? it : it.skip)(
  "names the side whose code runs when the compiler inlines a function of the other side",
  async () => {
    const out = await bundled(
      "inlined",
      {
        "app/lines.js": LINES,
        "app/small.js": `export function appSmall() { return globalThis.lines(); }`,
        "engine/engine.js": `import { appSmall } from "../app/small.js";
export function engineSmall(run) { return run(); }
globalThis.engineOuter = function engineOuter() { return appSmall(); };`,
        "app/main.js": `import { engineSmall } from "../engine/engine.js";
import { lines } from "./lines.js";
globalThis.lines = lines;
globalThis.appOuter = function appOuter() { return engineSmall(globalThis.lines); };
print(JSON.stringify([globalThis.engineOuter(), globalThis.appOuter()]));`,
      },
      false,
    );
    const print = async (
      flags: Array<string>,
    ): Promise<Array<Array<string>>> => {
      execFileSync(
        hermesc(),
        [...flags, "-output-source-map", "-out=main.hbc", "main.js"],
        { cwd: out },
      );
      const compiled = readFileSync(path.join(out, "main.hbc.map"), "utf8");
      const composed = remapping(compiled, (file, { depth }) =>
        depth === 1 && file === "main.js"
          ? readFileSync(path.join(out, "main.js.map"), "utf8")
          : null,
      ).toString();
      const starts = appStarts(
        compiled,
        composed,
        out,
        new Set(
          ["main.js", "lines.js", "small.js"].map((file) =>
            path.join(root, "inlined/app", file),
          ),
        ),
      );
      const [line = ""] = await runOnVm(path.join(out, "main.hbc"));
      return (JSON.parse(line) as Array<Array<Line>>).map((lines) =>
        lines
          .filter(([name]) => name != null && name !== "global")
          .map(
            ([name, , address]) =>
              `${name} ${starts.filter((start) => start <= address).length % 2 === 1 ? "app" : "engine"}`,
          ),
      );
    };
    expect(await print(HERMESC_FLAGS)).toEqual([
      ["lines app", "appSmall app", "engineOuter engine"],
      ["lines app", "engineSmall engine", "appOuter app"],
    ]);
    expect(
      await print(HERMESC_FLAGS.filter((flag) => flag !== "-fno-inline")),
    ).toEqual([
      ["lines app", "engineOuter app"],
      ["lines app", "appOuter app"],
    ]);
  },
);
