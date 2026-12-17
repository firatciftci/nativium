import type { DevState } from "@nativium/core/internal/dev-client";
import type { HotPayload } from "vite";
import type {
  EvaluatedModuleNode,
  ModuleRunnerContext,
  ModuleRunnerTransport,
} from "vite/module-runner";
import {
  ENGINE_GLOBAL,
  ENGINE_URL,
  host,
  inspectWith,
  listen,
  record,
  send,
  SOURCE_MAP_PATH,
  state,
} from "@nativium/core/internal/dev-client";
import { ESModulesEvaluator, ModuleRunner } from "vite/module-runner";
import { Prefetcher } from "./dev-prefetch.ts";

type Payload = { type?: string; err?: { message?: string; stack?: string } };
type Factory = (...context: Array<unknown>) => Promise<void>;
type Engine = Record<string, [Factory, Array<string>] | undefined>;
type Import = (url: unknown, ...rest: Array<unknown>) => unknown;

const native = host();
const CONTEXT = [
  "__vite_ssr_exports__",
  "__vite_ssr_import_meta__",
  "__vite_ssr_import__",
  "__vite_ssr_dynamic_import__",
  "__vite_ssr_exportAll__",
  "__vite_ssr_exportName__",
  "__rolldown_runtime__",
];
const IMPORTS = new Set(["__vite_ssr_import__", "__vite_ssr_dynamic_import__"]);
const IMPORT_CALL = /(__vite_ssr_(?:dynamic_)?import__\()"([^"]+)"/g;

function withURLs(
  code: string,
  urls: Record<string, string> | undefined,
): string {
  if (urls == null) return code;
  return code.replaceAll(
    IMPORT_CALL,
    (_match, call: string, url: string) =>
      `${call}${JSON.stringify(urls[url] ?? url)}`,
  );
}

function loadEngine(): Engine {
  if (native.load?.(ENGINE_URL) !== true) return {};
  const table = Reflect.get(globalThis, ENGINE_GLOBAL) as Engine | undefined;
  Reflect.deleteProperty(globalThis, ENGINE_GLOBAL);
  return table ?? {};
}

const engine = loadEngine();
const fetched = new Map<string, string>();

const vite: { deliver?: (payload: HotPayload) => void; runner?: ModuleRunner } =
  {};

const prefetcher = new Prefetcher(
  (payload) => send({ channel: "vite", payload }),
  (payload) => vite.deliver?.(payload),
  (url) => vite.runner?.evaluatedModules.getModuleByUrl(url)?.meta != null,
);

const transport: ModuleRunnerTransport = {
  connect({ onMessage }) {
    vite.deliver = onMessage;
  },
  send(payload) {
    prefetcher.send(payload);
  },
};

type Fetched = {
  data?: {
    data?: {
      result?: {
        code?: unknown;
        key?: unknown;
        imports?: Array<string>;
        urls?: Record<string, string>;
      };
    } | null;
  } | null;
};

function restore(payload: Payload): void {
  if (payload.type !== "custom") return;
  const result = (payload as Fetched).data?.data?.result;
  if (typeof result?.key !== "string") return;
  const { urls } = result;
  if (typeof result.code === "string") {
    fetched.set(result.key, result.code);
    native.keepModule?.(result.key, result.code);
    result.code = withURLs(result.code, urls);
    return;
  }
  const built = engine[result.key];
  if (built != null) {
    result.code = "";
    result.imports = built[1].map((url) => urls?.[url] ?? url);
    return;
  }
  const code = fetched.get(result.key) ?? native.moduleCode?.(result.key);
  if (code == null)
    throw new Error(
      `the dev server skipped module code that the app doesn't hold (${result.key})`,
    );
  result.code = withURLs(code, urls);
}

function receiveVite(payload: Payload): void {
  if (payload.type === "full-reload" && native.reload != null) {
    native.reload("location" in globalThis ? location.href : undefined);
    return;
  }
  if (payload.type === "error")
    record("error", [payload.err?.stack ?? payload.err?.message]);
  restore(payload);
  if (prefetcher.receive(payload as HotPayload)) return;
  vite.deliver?.(payload as HotPayload);
}

function servedURL(file: string, root: string): string {
  const served =
    root !== "" && file.startsWith(`${root}/`)
      ? file.slice(root.length)
      : `/@fs${file.startsWith("/") ? "" : "/"}${file}`;
  const base =
    native.baseURL ?? ("location" in globalThis ? location.href : undefined);
  return base == null
    ? `file://${file.startsWith("/") ? "" : "/"}${encodeURI(file)}`
    : `${/^[a-z][\w+.-]*:\/\/[^/?#]*/iu.exec(base)?.[0] ?? ""}${encodeURI(served)}`;
}

async function didRunWithURL(
  context: ModuleRunnerContext,
  code: string,
  module?: Readonly<EvaluatedModuleNode>,
): Promise<boolean> {
  if (
    module == null ||
    native.baseURL == null ||
    native.platform === "headless"
  )
    return false;
  const map = new URL(
    `${SOURCE_MAP_PATH}?url=${encodeURIComponent(module.url)}`,
    native.baseURL,
  );
  const run: unknown = native.evaluate?.(
    `(async function (${CONTEXT.join(", ")}) {"use strict";${code}\n})\n//# sourceMappingURL=${map.href}`,
    new URL(module.url, native.baseURL).href,
  );
  if (typeof run !== "function") return false;
  await (Reflect.apply(
    run,
    undefined,
    CONTEXT.map((name): unknown => Reflect.get(context, name)),
  ) as Promise<void>);
  Object.seal(context.__vite_ssr_exports__);
  return true;
}

class Evaluator extends ESModulesEvaluator {
  override async runInlinedModule(
    context: ModuleRunnerContext,
    code: string,
    module?: Readonly<EvaluatedModuleNode>,
  ): Promise<void> {
    const meta = module?.meta;
    const key: unknown = meta == null ? undefined : Reflect.get(meta, "key");
    const built = typeof key === "string" ? engine[key] : undefined;
    if (built == null || meta == null) {
      if (!(await didRunWithURL(context, code, module)))
        await super.runInlinedModule(context, code);
      return;
    }
    const urls = Reflect.get(meta, "urls") as
      | Record<string, string>
      | undefined;
    const [run] = built;
    await run(
      ...CONTEXT.map((name): unknown => {
        const value = Reflect.get(context, name) as unknown;
        if (urls == null || !IMPORTS.has(name)) return value;
        const load = value as Import;
        return (url: unknown, ...rest: Array<unknown>) =>
          load(typeof url === "string" ? (urls[url] ?? url) : url, ...rest);
      }),
    );
    Object.seal(context.__vite_ssr_exports__);
  }

  override async runExternalModule(file: string): Promise<unknown> {
    const origin =
      native.baseURL == null ? null : new URL(native.baseURL).origin;
    if (origin == null || !file.startsWith(`${origin}/`) || vite.runner == null)
      return super.runExternalModule(file);
    return vite.runner.import(file.slice(origin.length));
  }
}

async function boot(
  entry: string,
  root: string,
  driver: string,
  globals: string,
): Promise<void> {
  const runner = new ModuleRunner(
    {
      transport,
      sourcemapInterceptor: false,
      hmr: { logger: false },
      createImportMeta: (path) => ({
        filename: path,
        dirname: path.slice(0, path.lastIndexOf("/")),
        url: servedURL(path, root),
        env: {
          MODE: "development",
          DEV: true,
          PROD: false,
          SSR: false,
          BASE_URL: "/",
        },
        resolve: () => {
          throw new Error("import.meta.resolve is not supported");
        },
        glob: () => {
          throw new Error("import.meta.glob is replaced at build time");
        },
      }),
    },
    new Evaluator(),
  );
  vite.runner = runner;
  state.hotContext = (url) => {
    const ensure: unknown = Reflect.get(runner, "ensureModuleHotContext");
    return typeof ensure === "function"
      ? (Reflect.apply(ensure, runner, [url]) as unknown)
      : undefined;
  };
  try {
    await runner.import(globals);
    const { drive, inspect } =
      await runner.import<Required<Pick<DevState, "drive" | "inspect">>>(
        driver,
      );
    try {
      await runner.import(entry);
    } finally {
      state.drive = drive;
      inspectWith(inspect);
      const waiting = state.waiting ?? [];
      state.waiting = null;
      for (const run of waiting) run();
    }
  } catch (error) {
    record("error", [error]);
  }
}

listen(
  (message) => {
    if (message.channel === "vite") receiveVite(message.payload as Payload);
    else if (message.channel === "start")
      void boot(message.entry, message.root, message.driver, message.globals);
  },
  [...(native.heldModules?.() ?? []), ...Object.keys(engine)],
);
