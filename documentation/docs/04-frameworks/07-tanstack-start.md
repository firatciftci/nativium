---
title: TanStack Start
---

A TanStack Start app runs on iOS and Android with the same routes, loaders, and server functions it has on the web. To start from the template:

```sh
pnpm create nativium my-app --template tanstack-start
```

If you already have an app, add `@nativium/tanstack-start` to its dependencies. Put `nativium` after `tanstackStart` and `react`, which keep the config they had. `nativium` finds the integration in your `package.json`:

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

The phone takes the place of the browser, but your server stays a server:

| On the phone                    | On your server                      |
| ------------------------------- | ----------------------------------- |
| route components and the router | server functions (`createServerFn`) |
| `loader` and `beforeLoad`       | server routes                       |
|                                 | request middleware                  |

Loaders in TanStack Start run wherever the page renders. On a phone, the server renders nothing, so the app runs the loaders for every page itself, including the first one.

In development, the server is `nativium dev`; in a release app, it's the TanStack Start app you deployed at `app.origin`. The app calls your server functions on that server with the same requests a browser sends.

## The first page

When you run `nativium build`, Nativium opens your app's first page against your production build and puts the server function responses that the page loads into the app. A release app shows its first page from those responses right away, even without a connection. It then asks your server again and shows the new data if it has changed. Because the build sends no cookies, a first page that depends on who is signed in shows the signed-out version until your server answers.

## What's different on the phone

- `src/client.tsx` doesn't run on the phone, because the app starts from Start's own client.
- `<Scripts />` renders nothing on the phone, because the app has no HTML page to hydrate.
