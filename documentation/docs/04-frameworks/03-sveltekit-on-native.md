---
title: SvelteKit
---

A SvelteKit app runs on iOS and Android with the routes, `load` functions, and form actions it has on the web. Start with the template:

```sh
pnpm create nativium my-app --template sveltekit
```

If you already have an app, add `@nativium/sveltekit` to your dependencies. Put `nativium` after SvelteKit's own plugin, which keeps the config it had. `nativium` finds the integration in your `package.json`:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    sveltekit({ adapter: adapter() }),
    nativium({
      app: {
        name: "Todos",
        id: "com.example.todos",
        origin: "https://todos.example.com",
      },
    }),
  ],
});
```

The app starts from SvelteKit's own client, with no `src/main.ts`.

## Where your code runs

The phone takes the place of the browser, and your server stays a server:

| On the phone               | On your server          |
| -------------------------- | ----------------------- |
| components and the router  | server `load` functions |
| universal `load` functions | form actions            |
| `hooks.client.ts`          | `+server.ts` endpoints  |
|                            | `hooks.server.ts`       |

In development, the server is `nativium dev`; in a release app, it's the SvelteKit app that you deployed at `app.origin`. The app sends that server the same requests a browser would, with the same cookies.

The server renders nothing for a phone, while the app renders every page itself, the first one too.

## Navigation

Links, `goto`, preloading, snapshots, and scroll positions work the way they do on the web.

- The back button and the back gesture on Android go back in the app's history, and so does a swipe from the left edge on iOS.
- With `data-sveltekit-preload-data`, a page starts to load as soon as the finger lands on a link.
- A link with `data-sveltekit-reload` restarts the app at the new page.

## Forms

Form actions work with or without `use:enhance`. Without it, a browser would load a new page, but the native app posts the form itself and shows the same result.

## When you deploy a new version

People keep the version they installed, so your server keeps getting requests from old versions of the app. Don't remove a route or an action while those old versions still call it.

The app notices a new deployment the way a browser does, and it sets `updated.current`:

```svelte
<!--- file: src/routes/+layout.svelte --->
<script lang="ts">
  import { updated } from "$app/state";

  let { children } = $props();
</script>

{#if updated.current}
  <p>A new version is available in the store.</p>
{/if}

{@render children()}
```
