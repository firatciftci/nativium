---
title: TanStack Start
---

A TanStack Start app runs on iOS and Android with the same routes, loaders, and server functions it has on the web. To start from the template:

```sh
pnpm create nativium my-app --template tanstack-start
```

If you already have an app, add `@nativium/tanstack-start` to its dependencies. Keep the existing configuration for `tanstackStart` and `react` and put `nativium` after both. `nativium` finds the integration in your `package.json`:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tanstackStart(),
    react(),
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

## Where your code runs

Code that runs in the browser on the web runs on the phone instead. Server code still runs on your server:

| On the phone                    | On your server                      |
| ------------------------------- | ----------------------------------- |
| route components and the router | server functions (`createServerFn`) |
| `loader` and `beforeLoad`       | server routes                       |
|                                 | request middleware                  |

TanStack Start runs loaders wherever the page renders. On a phone, the app renders every page, including the first one, so all loaders run on the phone.

The app calls your server functions with the same requests a browser sends. In development, it sends those requests to `nativium dev`. In a release app, it sends them to the TanStack Start app you deployed at `app.origin`.

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## The first page

A release app shows the first page right away, even without a connection. It uses server function responses saved during the build, then requests fresh data from your server and updates the page if the data has changed.

When you run `nativium build`, Nativium opens the first page of your production build and bundles the server function responses for that page with the app. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

By default, the app keeps nothing from your server on the phone, so every start uses the bundled version until your server responds. If the response differs from the version on the screen, the app requests it once more to update the page, so a page that depends on who's signed in takes two requests at every start. To start with the last response instead, and to have it without a connection, send it with this header:

```
cache-control: private, max-age=0, stale-while-revalidate=86400
```

The second request then happens only when the response has changed since the last start.

That response then stays on the phone after someone signs out, and the next start can show it to whoever opens the app. If it belongs to an account, your app [has to handle sign-out itself](loading-data#signing-out).

This covers the server functions that a route's `loader` or `beforeLoad` calls before its first `await`. Any other server function call, such as one from a component, always goes to your server.

## What's different on the phone

- `src/client.tsx` doesn't run on the phone, because the app starts from Start's own client.
- `<Scripts />` renders nothing on the phone, because the app has no HTML page to hydrate.
