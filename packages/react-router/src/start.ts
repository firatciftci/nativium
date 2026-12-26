import type { ReactNode } from "react";
import type {
  DataRouter,
  UNSAFE_AssetsManifest as Manifest,
  UNSAFE_RouteModules as RouteModules,
} from "react-router";
import { registerModules, serverData } from "@nativium/core/integration";
import { createElement, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  UNSAFE_createBrowserHistory as createBrowserHistory,
  UNSAFE_createClientRoutes as createClientRoutes,
  UNSAFE_createRouter as createRouter,
  UNSAFE_createClientRoutesWithHMRRevalidationOptOut as createRoutesForHMR,
  UNSAFE_defaultMapRouteProperties as defaultMapRouteProperties,
  UNSAFE_FrameworkContext as FrameworkContext,
  UNSAFE_getTurboStreamSingleFetchDataStrategy as getDataStrategy,
  UNSAFE_hydrationRouteProperties as hydrationRouteProperties,
  matchRoutes,
  UNSAFE_RemixErrorBoundary as RemixErrorBoundary,
} from "react-router";
import { RouterProvider } from "react-router/dom";

type Payload = {
  manifest: Manifest;
  pages: Array<string>;
  basename: string;
  ssr: boolean;
  future: Record<string, unknown>;
};
type Modules = Record<string, () => Promise<RouteModules[string]>>;
type Framework = NonNullable<
  Parameters<typeof FrameworkContext.Provider>[0]["value"]
>;

function App({
  router,
  value,
}: {
  router: DataRouter;
  value: Framework;
}): ReactNode {
  const [location, setLocation] = useState(router.state.location);
  useLayoutEffect(
    () =>
      router.subscribe((state) => {
        setLocation(state.location);
      }),
    [router],
  );
  return createElement(
    FrameworkContext.Provider,
    { value },
    createElement(
      RemixErrorBoundary,
      { location },
      createElement(RouterProvider, { router }),
    ),
  );
}

export async function startReactRouter(
  modules: Modules,
  { manifest, pages, basename, ssr: isServerRendered, future }: Payload,
): Promise<void> {
  registerModules(modules);
  const isSpaMode = !isServerRendered;
  const routeModules: RouteModules = {};
  const table = createClientRoutes(
    manifest.routes,
    routeModules,
    null,
    isServerRendered,
    isSpaMode,
  );
  const matched = matchRoutes(table, location, basename) ?? [];
  await Promise.all(
    matched.map(async ({ route }) => {
      const entry = manifest.routes[route.id];
      const load = entry == null ? undefined : modules[entry.module];
      if (load != null) routeModules[route.id] = await load();
    }),
  );
  let router: DataRouter | null = null;
  const current = (): DataRouter => {
    if (router == null) throw new Error("the router hasn't started yet");
    return router;
  };
  router = createRouter({
    routes: createClientRoutes(
      manifest.routes,
      routeModules,
      null,
      isServerRendered,
      isSpaMode,
    ),
    history: createBrowserHistory(),
    basename,
    mapRouteProperties: defaultMapRouteProperties,
    hydrationRouteProperties,
    dataStrategy: getDataStrategy(
      current,
      manifest,
      routeModules,
      isServerRendered,
      async (request) => fetch(request),
      false,
      undefined,
      true,
    ),
  });
  const routeDiscovery = {
    mode: "initial" as const,
    manifestPath: "/__manifest",
  };
  Object.assign(router, { createRoutesForHMR });
  Object.assign(globalThis, {
    __reactRouterContext: {
      basename,
      future,
      ssr: isServerRendered,
      isSpaMode,
      routeDiscovery,
    },
    __reactRouterManifest: manifest,
    __reactRouterRouteModules: routeModules,
    __reactRouterDataRouter: router,
    __nativium_router: {
      goto: async (url: string): Promise<boolean> => {
        const target = new URL(url, location.href);
        if (target.origin !== location.origin) return false;
        await current().navigate(target.pathname + target.search + target.hash);
        return true;
      },
    },
  });
  serverData({
    match: ({ pathname }) => pathname.endsWith(".data"),
    types: ["text/x-script"],
    headers: /^x-remix-/u,
    page: ({ pathname }) => {
      const found = matchRoutes(table, pathname, basename) ?? [];
      return pages.includes(found.at(-1)?.route.id ?? "")
        ? found.map(({ route }) => route.path ?? "").join("/")
        : null;
    },
    refresh: async () => router.revalidate(),
  });
  router.initialize();
  if (!router.state.initialized)
    await new Promise<void>((resolve) => {
      const stop = current().subscribe(({ initialized }) => {
        if (!initialized) return;
        stop();
        resolve();
      });
    });
  createRoot(document).render(
    createElement(App, {
      router,
      value: {
        manifest,
        routeModules,
        future,
        ssr: isServerRendered,
        isSpaMode,
        routeDiscovery,
      },
    }),
  );
}

export { type UNSAFE_AssetsManifest as Manifest } from "react-router";
