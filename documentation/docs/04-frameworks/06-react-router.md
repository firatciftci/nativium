---
title: React Router
---

A React Router app in framework mode runs on iOS and Android with the same routes, loaders, and actions it has on the web. You can start with the template:

```sh
pnpm create nativium my-app --template react-router
```

If you already have an app, add `@nativium/react-router` to its dependencies. Put `nativium` after React Router's own plugin, which keeps the config it had. `nativium` finds the integration in your `package.json`:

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

The phone takes the place of the browser; your server stays a server:

| On the phone                      | On your server     |
| --------------------------------- | ------------------ |
| route components and the router   | `loader` functions |
| `clientLoader` and `clientAction` | `action` functions |
|                                   | `entry.server.tsx` |

In development, the server is `nativium dev`. In a release app, it's the React Router app you deployed at `app.origin`. The app loads each page's data from that server with the same `.data` requests a browser sends.

The app renders every page itself and shows the first page once its loaders answer. The server renders nothing for a phone.

## What's different on the phone

- `app/entry.client.tsx` doesn't run on the phone, because the app starts from React Router's own client.
- `<Scripts />` and `<ScrollRestoration />` render nothing on the phone, because the app has no HTML page to hydrate.
- The app knows every route from the start, so it never asks the server for the route manifest.
- Route modules aren't split into chunks on the phone, and prerendered `.data` files aren't bundled into the app yet.
