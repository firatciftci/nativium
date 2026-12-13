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

If your app still builds with `next build`, move it to vinext first, using vinext's `vinext init` to set that up.

## Where your code runs

The phone takes the place of the browser, but your server stays a server:

| On the phone                       | On your server                    |
| ---------------------------------- | --------------------------------- |
| Client Components (`"use client"`) | Server Components and layouts     |
| `next/link` and `next/navigation`  | Server Functions (`"use server"`) |
|                                    | route handlers and middleware     |

In development, the server is `nativium dev`; in a release app, it's the vinext app you deployed at `app.origin`, such as `vinext start`. The app asks that server for each page's Server Component payload and calls your Server Functions with the same requests a browser sends.

## The first page

When you run `nativium build`, Nativium opens your app's first page against your production build and puts the Server Component payload that the page loads into the app. A release app shows its first page from that payload right away, even without a connection. It then asks your server again and shows the new page if it has changed. Because the build sends no cookies, a first page that depends on who is signed in shows the signed-out version until your server answers.

## What's different on the phone

- The server renders no HTML for a phone, so the app renders every page from its Server Component payload, as a browser does after a client-side navigation.
- Pages aren't split into chunks on the phone.
