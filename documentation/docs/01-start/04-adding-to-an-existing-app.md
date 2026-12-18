---
title: Adding to an existing app
---

If your app builds with Vite and renders to the DOM, you can run it on iOS and Android without a rewrite. The web version stays as it is.

Install the plugin and the command-line tool:

```sh
pnpm add @nativium/core
pnpm add -D nativium @nativium/vite
```

pnpm pauses until you allow or deny the `core-js` install script. Nativium doesn't need that script, so deny it:

```yaml
/// file: pnpm-workspace.yaml
allowBuilds:
  core-js: false
```

Add `nativium` as the last plugin in your Vite config. If your entry file isn't `/src/main.ts`, pass its path to the plugin:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      entry: "/src/index.ts",
      app: { name: "Notes", id: "com.example.notes" },
    }),
  ],
});
```

For Svelte and SvelteKit apps, which also replace their own Vite plugin, see [Svelte](svelte) and [SvelteKit](sveltekit-on-native).

Then add `.nativium/` to `.gitignore`, and run the app on a device:

```sh
pnpm nativium dev ios
```

## What usually needs work

- CSS that the core doesn't support yet. The build warns you about unsupported CSS in your own files but doesn't check files in `node_modules`.
- Code that uses a browser API Nativium doesn't have. [Web API support](web-api-support) lists them.
- A layout that runs under the status bar needs [safe areas](units-and-safe-areas#safe-areas) and `viewport-fit=cover`.
- Requests to a server on another origin. The app has its own origin, so the server must allow that origin through CORS. See [the page origin](building-for-release#the-page-origin).

If something renders differently than in Chrome, check the [known differences](known-differences) first.
