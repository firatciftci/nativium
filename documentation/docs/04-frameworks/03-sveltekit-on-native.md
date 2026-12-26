---
title: SvelteKit
---

A SvelteKit app runs on iOS and Android with the routes, `load` functions, and form actions it has on the web. Start with the template:

```sh
pnpm create nativium my-app --template sveltekit
```

If you already have an app, add `@nativium/sveltekit` to your dependencies. Keep your existing SvelteKit plugin configuration and place `nativium` after the SvelteKit plugin. `nativium` finds the integration in your `package.json`:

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

Code that normally runs in the browser runs on the phone. Server code still runs on the server:

| On the phone               | On your server          |
| -------------------------- | ----------------------- |
| components and the router  | server `load` functions |
| universal `load` functions | form actions            |
| `hooks.client.ts`          | `+server.ts` endpoints  |
|                            | `hooks.server.ts`       |

In development, the app sends requests to `nativium dev`. In a release build, it sends requests to the SvelteKit app you deployed at `app.origin`. In both cases, the app sends the same requests a browser would, with the same cookies.

The native app renders every page, including the first one. The server doesn't render any pages for the phone.

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## Navigation

Links, `goto`, preloading, snapshots, and scroll positions work the way they do on the web.

- On Android, the back button and back gesture go back in the app's history. On iOS, swipe from the left edge to go back.
- With `data-sveltekit-preload-data`, the page starts loading as soon as the user touches the link.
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
