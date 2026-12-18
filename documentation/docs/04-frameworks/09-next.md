---
title: Next.js
---

A Next.js app runs on iOS and Android with the same App Router pages, Client Components, and Server Functions it has on the web. Nativium builds it with [vinext](https://github.com/cloudflare/vinext), which runs the Next.js API on Vite. To start from the template:

```sh
pnpm create nativium my-app --template next
```

If you already have an app on vinext, add `@nativium/next` to its dependencies and put `nativium` after `vinext` in `vite.config.ts`. `nativium` finds the integration in your `package.json`:

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";
import vinext from "vinext";

export default defineConfig({
  plugins: [
    vinext(),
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

If your app still builds with `next build`, run `vinext init` to move it to vinext first.

## Where your code runs

The phone takes the place of the browser, but your server stays a server:

| On the phone                       | On your server                    |
| ---------------------------------- | --------------------------------- |
| Client Components (`"use client"`) | Server Components and layouts     |
| `next/link` and `next/navigation`  | Server Functions (`"use server"`) |
|                                    | route handlers and middleware     |

In development, `nativium dev` runs the server. A release app connects to the vinext app you deployed at `app.origin`, for example with `vinext start`.

The app requests each page's Server Component payload and calls your Server Functions using the same requests a browser sends.

## The first page

A release app shows its first page right away, even without a connection. It then requests the page from your server and updates it if it has changed.

When you run `nativium build`, Nativium opens the first page of your production build and bundles the page's Server Component payload with the app. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

## What's different on the phone

- The server renders no HTML for a phone, so the app renders every page from its Server Component payload, as a browser does after a client-side navigation.
