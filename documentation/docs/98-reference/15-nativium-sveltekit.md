---
title: "@nativium/sveltekit"
---

The SvelteKit integration for Nativium, described in [SvelteKit on native](sveltekit-on-native).

<!-- generated: sveltekit -->

```ts
import { sveltekit } from "@nativium/sveltekit/vite";
```

<!-- end generated -->

## sveltekit

Returns the Vite plugins that build a SvelteKit app for the web and for native. Put it before [`nativium`](nativium-vite#nativium) and give it the same config as the `sveltekit` plugin of `@sveltejs/kit/vite`, which it runs for you. `ui` works as it does in [`svelte`](nativium-svelte#svelte).

<!-- generated: sveltekit-sveltekit -->

```ts
export function sveltekit(
  options?: KitOptions & { ui?: boolean },
): Promise<Array<Plugin>>;
```

<!-- end generated -->

## Types

### KitOptions

SvelteKit's `kit` config, plus the `preprocess` and `compilerOptions` that SvelteKit would otherwise read from your Svelte config. See [SvelteKit on native](sveltekit-on-native).

<!-- generated: sveltekit-KitOptions -->

```ts
export type KitOptions = Record<string, unknown> & {
  appDir?: string;
  files?: { src?: string; appTemplate?: string; routes?: string };
  paths?: { base?: string; assets?: string };
  version?: { name?: string; pollInterval?: number };
  outDir?: string;
  preprocess?: PreprocessorGroup | Array<PreprocessorGroup>;
  compilerOptions?: CompileOptions;
};
```

<!-- end generated -->
