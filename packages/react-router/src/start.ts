import type { ReactNode } from "react";
import type {
  DataRouter,
  UNSAFE_AssetsManifest as Manifest,
  UNSAFE_RouteModules as RouteModules,
} from "react-router";
import { registerModules, serverData } from "@nativium/core/integration";
import {
  didShowServerPage,
  takeFormAnswer,
} from "@nativium/core/internal/navigation";
import { createElement, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  UNSAFE_createBrowserHistory as createBrowserHistory,
  UNSAFE_createClientRoutes as createClientRoutes,
  UNSAFE_createRouter as createRouter,
  UNSAFE_createClientRoutesWithHMRRevalidationOptOut as createRoutesForHMR,
  UNSAFE_decodeViaTurboStream as decodeViaTurboStream,
  UNSAFE_defaultMapRouteProperties as defaultMapRouteProperties,
  UNSAFE_FrameworkContext as FrameworkContext,
  UNSAFE_getTurboStreamSingleFetchDataStrategy as getDataStrategy,
  UNSAFE_getHydrationData as getHydrationData,
  UNSAFE_hydrationRouteProperties as hydrationRouteProperties,
  matchRoutes,
  UNSAFE_RemixErrorBoundary as RemixErrorBoundary,
} from "react-router";
import { RouterProvider } from "react-router/dom";

type Modules = Record<string, () => Promise<RouteModules[string]>>;
type Framework = NonNullable<
  Parameters<typeof FrameworkContext.Provider>[0]["value"]
>;
type Payload = {
  manifest: Manifest;
  pages: Array<string>;
  basename: string;
  ssr: boolean;
  future: Framework["future"];
};

type State = Parameters<typeof getHydrationData>[0]["state"];

const STATE_PART =
  /<script[^>]*>window\.__reactRouterContext\.streamController\.enqueue\(("(?:[^"\\]|\\.)*")\);<\/script>/gu;

async function formState(): Promise<State | null> {
  const markup = await takeFormAnswer()?.text();
  const parts = [...(markup ?? "").matchAll(STATE_PART)].map(
    ([, part = '""']) => JSON.parse(part) as string,
  );
  const { body } = new Response(parts.join(""));
  if (body == null || parts.length === 0) return null;
  const { value } = await decodeViaTurboStream(body, globalThis);
  return value as State;
}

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

function addressOf(
  id: string,
  routes: Manifest["routes"],
  basename: string,
): string {
  const parts: Array<string> = [];
  let route = routes[id];
  while (route != null) {
    parts.unshift(route.path ?? "");
    route = route.parentId == null ? undefined : routes[route.parentId];
  }
  return `/${[basename, ...parts].join("/").split("/").filter(Boolean).join("/")}`;
}

export async function startReactRouter(
  modules: Modules,
  { manifest, pages, basename, ssr: isServerRendered, future }: Payload,
): Promise<void> {
  const isSpaMode = !isServerRendered;
  const routeModules: RouteModules = {};
  const table = createClientRoutes(
    manifest.routes,
    routeModules,
    null,
    isServerRendered,
    isSpaMode,
  );
  const page = ({ pathname }: URL): string | null => {
    const found = matchRoutes(table, pathname, basename) ?? [];
    return pages.includes(found.at(-1)?.route.id ?? "")
      ? found.map(({ route }) => route.path ?? "").join("/")
      : null;
  };
  if (
    await didShowServerPage("__reactRouterContext", page, {
      canReadForms: true,
    })
  )
    return;
  registerModules(modules);
  const matched = matchRoutes(table, location, basename);
  await Promise.all(
    (matched?.map(({ route }) => route.id) ?? ["root"]).map(async (id) => {
      const entry = manifest.routes[id];
      const load = entry == null ? undefined : modules[entry.module];
      if (load != null) routeModules[id] = await load();
    }),
  );
  const state = await formState();
  const routes = createClientRoutes(
    manifest.routes,
    routeModules,
    state,
    isServerRendered,
    isSpaMode,
  );
  let router: DataRouter | null = null;
  const current = (): DataRouter => {
    if (router == null) throw new Error("the router hasn't started yet");
    return router;
  };
  router = createRouter({
    routes,
    ...(state != null && {
      hydrationData: getHydrationData({
        state,
        routes,
        getRouteInfo: (id) => ({
          clientLoader: routeModules[id]?.clientLoader,
          hasLoader: manifest.routes[id]?.hasLoader === true,
          hasHydrateFallback: routeModules[id]?.HydrateFallback != null,
        }),
        location,
        basename,
        future,
        isSpaMode,
      }),
    }),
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
    page,
    pages: () => pages.map((id) => addressOf(id, manifest.routes, basename)),
    pageData: ({ pathname }) =>
      pathname.endsWith("/") ? `${pathname}_.data` : `${pathname}.data`,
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
