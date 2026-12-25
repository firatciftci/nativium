---
title: "@nativium/core/integration"
---

These functions connect a framework to Nativium. A framework that batches updates needs them to show changes on screen in the same frame as the event that caused them. An app that renders to the DOM doesn't need them. [`@nativium/svelte`](nativium-svelte) is built on these functions.

<!-- generated: integration -->

```ts
import {
  bindRef,
  createRef,
  onObserve,
  onSettle,
  registerModules,
  serverData,
} from "@nativium/core/integration";
```

<!-- end generated -->

## bindRef

Binds a ref to a mounted view through a function that calls one of the view's methods. Pass `null` to unbind the ref.

<!-- generated: integration-bindRef -->

```ts
export function bindRef(
  ref: object | undefined,
  invoke: ((fn: string, args: Array<unknown>) => unknown) | null,
): void;
```

<!-- end generated -->

## createRef

Creates a ref for a native view. The ref is an object whose methods call the corresponding methods on the bound view. Calling any of these methods while the view isn't mounted throws an error.

<!-- generated: integration-createRef -->

```ts
export function createRef<Methods extends object>(name: string): Methods;
```

<!-- end generated -->

## onObserve

Registers a function that makes the [`Observed`](nativium-core-native#observed) properties of native modules reactive in the framework.

The registered function receives a `start` function that subscribes to a property and returns a function that stops the subscription. The registered function itself returns a function that Nativium calls each time the property is read.

Svelte's integration passes `createSubscriber`.

<!-- generated: integration-onObserve -->

```ts
export function onObserve(
  observe: (
    start: (update: () => void) => (() => void) | undefined,
  ) => () => void,
): void;
```

<!-- end generated -->

## onSettle

Registers a function that applies the framework's pending updates to the DOM. Nativium calls it after every event, before it hands the changes to the core. Svelte's integration passes `flushSync`.

<!-- generated: integration-onSettle -->

```ts
export function onSettle(flush: () => void): void;
```

<!-- end generated -->

## registerModules

Registers the modules that the framework bundled for the specifiers it loads with `import()` (such as route modules). In the app's realm, a call to `import()` with one of these specifiers runs its loader instead of fetching the module. React Router's integration passes its route modules keyed by the paths that React Router imports.

<!-- generated: integration-registerModules -->

```ts
export function registerModules(
  loaders: Record<string, () => Promise<unknown>>,
): void;
```

<!-- end generated -->

## serverData

Serves the responses that the release build recorded for the app's first page and stores server data for offline use. The framework's native entry calls it before the framework sends its first request.

While the app is still on the page it launched on, the first request for a recorded URL gets the recorded response immediately. The app requests the same URL from the server in the background. If the response differs, the app stores the new response and calls `refresh` to reload the framework's data. The reload uses the new response without another request.

`match` selects which other same-origin `GET` requests to keep. The app stores their responses unless the server sends `no-store`. If the network fails, the app uses a stored response. At launch, it shows a stored response if it's still within its `stale-while-revalidate` window.

The app doesn't store or show at launch a response with an error status, a response that was redirected to another origin, or a response of the wrong type. The right types are those in `types` and, for a recorded URL, the type of the recorded response. The code that sent the request still gets the response.

`version` identifies the build that the stored responses belong to. By default, the name changes with every build.

SvelteKit's integration passes a test for `__data.json` requests as `match`, their two media types as `types`, and `invalidateAll` as `refresh`.

<!-- generated: integration-serverData -->

```ts
export function serverData(options: {
  match?: (url: URL) => boolean;
  types?: Array<string>;
  version?: string;
  refresh: () => Promise<void> | void;
}): void;
```

<!-- end generated -->

## Frameworks that start Vite themselves

An integration package exports `integration()` from its `./vite` entry, which `nativium` looks for in the app's `package.json`.

Some frameworks, such as Nuxt, start Vite themselves, so their apps have no `vite.config.ts`. For these frameworks, the `Integration` returned by `integration()` can include a `runner`. If present, `nativium dev` and `nativium build` call it instead of starting Vite:

```ts
import type { Build, DevServer, Integration } from "@nativium/vite/integration";
import { nativeApi } from "@nativium/vite/integration";

type Runner = {
  dev: (
    root: string,
    options: { port: number | undefined },
  ) => Promise<DevServer>;
  build: (
    root: string,
    options: { outDir: string | undefined; mode: string | undefined },
  ) => Promise<Build>;
};
```

`dev` starts the framework's dev server with `nativium()` among its Vite plugins. It returns its `origin`, a `close` function, and the `api` of the Nativium plugin, which `nativeApi(config.plugins)` finds in the resolved Vite config. The server must also serve the WebSocket that the plugin attaches to Vite's HTTP server. `build` runs the framework's production build, including the native build. Its `mode` is the value of `--mode`, or `undefined` without the flag, and the runner passes it to the framework as the Vite mode (or the framework's closest setting, such as Nuxt's environment name). It returns the Vite `root`, the native `outDir`, and the `hooks` from the app's config (`api.config.hooks`), which are functions and so can't go in the build output. When no integration has a `runner`, the CLI starts Vite from `vite.config.ts`.

## The build output

`nativium build` reads the native build from its `outDir` and nothing else, so another bundler could produce it. The directory holds:

- `main.js`, the app's entry script, and the scripts it loads
- the assets that the scripts reference, at the paths they use
- `nativium.json`, which describes the build

`nativium.json` has four fields:

```ts
type BuildManifest = {
  version: 1;
  app: AppOptions;
  config: Omit<AppConfig, "hooks">;
  capabilities: {
    families: Record<
      string,
      Array<{ file: string; line: number; column: number }>
    >;
    linked: Array<string>;
    specs: Array<string>;
  };
};
```

In the build output, the `nativium()` options are split between two fields. The `app` options appear in `app`. All other options except `hooks` appear in `config`.

`capabilities.families` lists each API family the bundle uses and the source locations that use it. `capabilities.linked` lists the families to link into the app after applying `capabilities.include` and `capabilities.exclude`. `capabilities.specs` names the native module specs in the bundle.

The CLI reads each spec from its package, compiles the scripts to Hermes bytecode, and leaves `nativium.json` out of the app.

## The first page in the bundle

An `Integration` can also have `prerender`, which starts the app's production server for the build and returns its URL:

```ts
import type { Build } from "@nativium/vite/integration";

type Origin = { url: string; close: () => Promise<void> };
type Prerender = (build: Build) => Promise<Origin>;
```

After the native build, `nativium build` calls `prerender` and opens the app's first page on the headless host, using the server supplied by that call as the origin. Until the network goes quiet, it records every same-origin `GET` response with status 200 that the page loads. Those responses go into the bundle, where `serverData` finds them.

`previewOrigin` starts Vite's preview server, which serves the production build of SvelteKit, React Router, TanStack Start, and vinext apps. Nuxt's integration starts `.output/server/index.mjs` instead.
