---
title: "@nativium/core/integration"
---

These connect a framework to Nativium. Unlike an app that renders to the DOM, which doesn't need them, a framework that batches its updates needs them, so that its changes reach the screen in the same frame as the event that caused them. [`@nativium/svelte`](nativium-svelte) is built on them.

<!-- generated: integration -->

```ts
import {
  bindRef,
  createRef,
  onObserve,
  onSettle,
} from "@nativium/core/integration";
```

<!-- end generated -->

## bindRef

Binds a ref to a mounted view through a function that calls one of its methods. Pass `null` to unbind it.

<!-- generated: integration-bindRef -->

```ts
export function bindRef(
  ref: object | undefined,
  invoke: ((fn: string, args: Array<unknown>) => unknown) | null,
): void;
```

<!-- end generated -->

## createRef

Creates a ref for a native view, an object whose methods call the view that the ref is bound to. Calling one while the view isn't mounted throws an error.

<!-- generated: integration-createRef -->

```ts
export function createRef<Methods extends object>(name: string): Methods;
```

<!-- end generated -->

## onObserve

Registers a function that makes the [`Observed`](nativium-core-native#observed) properties of native modules reactive in the framework. It receives a `start` function, which subscribes to a property and returns a function that stops, and returns a function that Nativium calls on each read of the property. Svelte's integration passes `createSubscriber`.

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

Registers a function that applies the framework's pending updates to the DOM. Nativium calls it after every event and before it hands the changes to the core. Svelte's integration passes `flushSync`.

<!-- generated: integration-onSettle -->

```ts
export function onSettle(flush: () => void): void;
```

<!-- end generated -->

## Frameworks that start Vite themselves

An integration package exports `integration()` from its `./vite` entry, which `nativium` looks for in the app's `package.json`. Some frameworks, such as Nuxt, start Vite themselves, so their apps have no `vite.config.ts`. For those, the `Integration` that `integration()` returns can have a `runner`, which `nativium dev` and `nativium build` call instead of starting Vite:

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
    options: { outDir: string | undefined },
  ) => Promise<Build>;
};
```

`dev` starts the framework's dev server with `nativium()` among its Vite plugins. It returns its `origin`, a `close` function, and the `api` of the Nativium plugin, which `nativeApi(config.plugins)` finds in the resolved Vite config. The server must also serve the WebSocket that the plugin attaches to Vite's HTTP server. `build` runs the framework's production build, including the native build. It returns the Vite `root`, the native `outDir`, and the same `api`. When no integration has a `runner`, the CLI starts Vite from `vite.config.ts`.
