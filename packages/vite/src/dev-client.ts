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
  hideError,
  host,
  inspectWith,
  listen,
  MODULE_CONTEXT,
  MODULE_PREFIX,
  record,
  send,
  showError,
  SOURCE_MAP_PATH,
  state,
} from "@nativium/core/internal/dev-client";
import { ESModulesEvaluator, ModuleRunner } from "vite/module-runner";
import { Prefetcher } from "./dev-prefetch.ts";
import { moduleURLs } from "./dev-urls.ts";

type Payload = {
  type?: string;
  err?: { message?: string; stack?: string; frame?: string };
};
type Factory = (...context: Array<unknown>) => Promise<void>;
type Engine = Record<string, [Factory, Array<string>] | undefined>;
type Import = (url: unknown, ...rest: Array<unknown>) => unknown;

const native = host();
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

const fetching = new Map<string, string>();

function trace(line: string): void {
  state.hot.push(line);
  if (state.hot.length > 200) state.hot.shift();
}

function outcome(
  result: { cache?: boolean; invalidate?: boolean } | undefined,
): string {
  if (result == null) return "error";
  if (result.cache === true) return "cache";
  return result.invalidate === true ? "code, invalidate" : "code";
}

function traced(payload: HotPayload, via = ""): HotPayload {
  if (payload.type === "update")
    trace(
      `update ${payload.updates.map((update) => `${update.path} accepts ${update.acceptedPath}`).join(", ")}`,
    );
  else if (payload.type === "full-reload") trace("full-reload");
  if (payload.type !== "custom" || payload.event !== "vite:invoke")
    return payload;
  const { id, name, data } = payload.data as {
    id?: unknown;
    name?: unknown;
    data?: unknown;
  };
  if (typeof id !== "string") return payload;
  if (id.startsWith("send:")) {
    if (name !== "fetchModule" || !Array.isArray(data)) return payload;
    const [url, , options] = data as [
      string,
      string,
      { cached?: boolean } | undefined,
    ];
    const key = id.slice("send:".length);
    if (fetching.has(key)) return payload;
    fetching.set(key, url);
    trace(`${id} ${url}${options?.cached === true ? " cached" : ""}`);
  } else if (id.startsWith("response:")) {
    const key = id.slice("response:".length);
    const result = (
      data as { result?: { cache?: boolean; invalidate?: boolean } } | null
    )?.result;
    const url = fetching.get(key);
    if (url == null) return payload;
    trace(`${via}${id} ${url} ${outcome(result)}`);
    fetching.delete(key);
  }
  return payload;
}

const prefetcher = new Prefetcher(
  (payload) => send({ channel: "vite", payload: traced(payload) }),
  (payload) => vite.deliver?.(traced(payload, "local ")),
  (url) => vite.runner?.evaluatedModules.getModuleByUrl(url)?.meta != null,
);

const transport: ModuleRunnerTransport = {
  connect({ onMessage }) {
    vite.deliver = onMessage;
  },
  send(payload) {
    prefetcher.send(traced(payload));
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
  if (payload.type === "error") {
    record("error", [payload.err?.stack ?? payload.err?.message]);
    showError(payload.err?.message ?? "", payload.err?.frame);
  } else if (payload.type === "update") hideError();
  restore(payload);
  traced(payload as HotPayload);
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

function builtOf(
  module: Readonly<EvaluatedModuleNode> | undefined,
): Engine[string] {
  const { meta } = module ?? {};
  const key: unknown = meta == null ? undefined : Reflect.get(meta, "key");
  return typeof key === "string" ? engine[key] : undefined;
}

function isEngineModule(id: string, seen = new Set<string>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const module = vite.runner?.evaluatedModules.getModuleById(id);
  if (module == null) return false;
  return (
    builtOf(module) != null ||
    [...module.importers].some((importer) => isEngineModule(importer, seen))
  );
}

const scripts = new Map<string, string>();
native.scriptSide = (url) => {
  const id = scripts.get(url);
  if (id == null) return null;
  return isEngineModule(id) ? "engine" : "app";
};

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
  const { url, map } = moduleURLs(native.baseURL, module.url, SOURCE_MAP_PATH);
  const run: unknown = native.evaluate?.(
    `${MODULE_PREFIX}${code}\n})\n//# sourceMappingURL=${map}`,
    url,
  );
  if (typeof run !== "function") return false;
  scripts.set(url, module.id);
  await (Reflect.apply(
    run,
    undefined,
    MODULE_CONTEXT.map((name): unknown => Reflect.get(context, name)),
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
    const built = builtOf(module);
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
      ...MODULE_CONTEXT.map((name): unknown => {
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
      hmr: {
        logger: {
          debug: (...values) => {
            trace(`hmr ${values.map(String).join(" ")}`);
          },
          error: (error) => {
            trace(
              `hmr error ${error instanceof Error ? (error.stack ?? error.message) : error}`,
            );
          },
        },
      },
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
    record("error", [error], true);
  }
}

listen(
  (message) => {
    switch (message.channel) {
      case "vite": {
        receiveVite(message.payload as Payload);
        break;
      }
      case "overlay": {
        showError(message.text, message.frame);
        break;
      }
      case "start": {
        void boot(message.entry, message.root, message.driver, message.globals);
        break;
      }
      default:
    }
  },
  [...(native.heldModules?.() ?? []), ...Object.keys(engine)],
);
