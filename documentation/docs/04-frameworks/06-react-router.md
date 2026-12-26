---
title: React Router
---

A React Router app in framework mode runs on iOS and Android with the same routes, loaders, and actions it has on the web. You can start with the template:

```sh
pnpm create nativium my-app --template react-router
```

If you already have an app, add `@nativium/react-router` to its dependencies. Keep your existing React Router plugin configuration and put `nativium` after the React Router plugin. `nativium` finds the integration in your `package.json`:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    reactRouter(),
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

The phone runs the code that would run in the browser. Server code still runs on your server:

| On the phone                      | On your server     |
| --------------------------------- | ------------------ |
| route components and the router   | `loader` functions |
| `clientLoader` and `clientAction` | `action` functions |
|                                   | `entry.server.tsx` |

The server renders nothing for a phone, so the app renders every page itself. It loads each page's data from the server with the same `.data` requests a browser sends.

In development, the server is `nativium dev`. In a release app, it's the React Router app you deployed at `app.origin`.

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## The first page

A release app shows its first page right away, even without a connection. It then requests the page's data from your server and updates the page if the data has changed.

When you run `nativium build`, Nativium opens the first page against your production build and bundles the page's `.data` responses with the app. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

By default, the app keeps nothing from your server on the phone, so every start uses the bundled version until your server responds. If the response differs from the version on the screen, the app requests it once more to update the page, so a page that depends on who's signed in takes two requests at every start. To start with the last response instead, and to have it without a connection, send it with this header:

```
cache-control: private, max-age=0, stale-while-revalidate=86400
```

The second request then happens only when the response has changed since the last start.

That response then stays on the phone after someone signs out, and the next start can show it to whoever opens the app. If it belongs to an account, your app [has to handle sign-out itself](loading-data#signing-out).

Requests that your own code sends with `fetch` always go to your server.

## What's different on the phone

- `app/entry.client.tsx` doesn't run on the phone, because the app starts from React Router's own client.
- `<Scripts />` and `<ScrollRestoration />` render nothing on the phone, because the app has no HTML page to hydrate.
- The app knows every route from the start, so it never asks the server for the route manifest.
