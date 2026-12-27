import { serverData } from "@nativium/core/integration";
import { didShowServerPage } from "@nativium/core/internal/navigation";
import { StartClient } from "@tanstack/react-start/client";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

type Run = (...args: Array<unknown>) => unknown;
type Route = {
  fullPath: string;
  lazyFn?: unknown;
  options: {
    beforeLoad?: Run;
    component?: unknown;
    loader?: Run | { handler?: Run };
  };
};
type Router = {
  basepath: string;
  getMatchedRoutes: (pathname: string) => [unknown, unknown, Route | undefined];
  invalidate: () => Promise<void>;
  options: {
    context?: { queryClient?: Partial<QueryClient> };
    hydrate?: unknown;
  };
  routesById: Record<string, Route>;
};
type QueryClient = {
  invalidateQueries: (filters: { refetchType: "all" }) => Promise<void>;
};
type StartOptions = { serverFns?: { fetch?: typeof fetch } };

const running = { loader: false, pageFetch: false };

function during<Args extends Array<unknown>, Result>(
  phase: keyof typeof running,
  run: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => {
    running[phase] = true;
    try {
      return run(...args);
    } finally {
      running[phase] = false;
    }
  };
}

function isPage({ lazyFn, options }: Route): boolean {
  return options.component != null || lazyFn != null;
}

function markLoaders({ routesById }: Router): void {
  for (const { options } of Object.values(routesById)) {
    const { beforeLoad, loader } = options;
    if (beforeLoad != null) options.beforeLoad = during("loader", beforeLoad);
    if (typeof loader === "function") options.loader = during("loader", loader);
    else if (loader?.handler != null)
      options.loader = { ...loader, handler: during("loader", loader.handler) };
  }
}

function onGlobal<Value>(
  name: string,
  read: (value: Value | undefined) => Value | undefined,
  written: (value: Value) => void,
): void {
  let current: Value | undefined;
  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: true,
    get: () => read(current),
    set(value: Value) {
      written(value);
      current = value;
    },
  });
}

function pageOf(router: Router | null, { pathname }: URL): string | null {
  const route = router?.getMatchedRoutes(pathname)[2];
  return route != null && isPage(route) ? route.fullPath : null;
}

export async function startTanStack(
  routes: () => Promise<Router>,
): Promise<void> {
  const isShown = await didShowServerPage("$_TSR", async (url) =>
    pageOf(await routes(), url),
  );
  if (isShown) return;
  Reflect.set(globalThis, "$_TSR", {
    router: { matches: [] },
    buffer: [],
    initialized: false,
    h() {},
  });
  let router: Router | null = null;
  onGlobal<Router>(
    "__TSR_ROUTER__",
    (value) => value,
    (value) => {
      router = value;
      markLoaders(value);
    },
  );
  onGlobal<StartOptions>(
    "__TSS_START_OPTIONS__",
    (options) => {
      if (!running.loader) return options;
      const { serverFns } = options ?? {};
      const pageFetch = during("pageFetch", serverFns?.fetch ?? fetch);
      return { ...options, serverFns: { ...serverFns, fetch: pageFetch } };
    },
    () => {
      delete router?.options.hydrate;
    },
  );
  serverData({
    match: (_, headers) => running.pageFetch && headers.has("x-tsr-serverfn"),
    types: ["application/json"],
    headers: /^x-tss-/u,
    page: (url) => pageOf(router, url),
    pages: () =>
      Object.values(router?.routesById ?? {})
        .filter((route) => isPage(route))
        .map(
          ({ fullPath }) =>
            (router?.basepath ?? "").replace(/\/$/u, "") + fullPath,
        ),
    refresh: async () => {
      await router?.options.context?.queryClient?.invalidateQueries?.({
        refetchType: "all",
      });
      await router?.invalidate();
    },
  });
  createRoot(document).render(createElement(StartClient));
}
