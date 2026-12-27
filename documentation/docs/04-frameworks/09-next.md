---
title: Next.js
---

A Next.js app runs on iOS and Android with the same pages it has on the web, whether they use the App Router, the Pages Router, or both. Nativium builds it with [vinext](https://github.com/cloudflare/vinext), which runs the Next.js API on Vite. To start from the template:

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

| On the phone                                      | On your server                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------- |
| Client Components (`"use client"`)                | Server Components, layouts, and Server Functions (`"use server"`) |
| Pages Router pages and `_app`                     | `getStaticProps`, `getServerSideProps`, and `_document`           |
| `next/link`, `next/navigation`, and `next/router` | route handlers, API routes, middleware, redirects, and rewrites   |

The build leaves `getStaticProps` and `getServerSideProps` out of the app, but their source stays in the [source maps](building-for-release#stack-traces) in `dist/native`, so don't publish those.

In development, `nativium dev` runs the server. A release app connects to the vinext app you deployed at `app.origin`, for example with `vinext start`.

The app loads page data and calls your Server Functions with the same requests a browser sends. `getInitialProps` runs where it does on the web: on the server for the page the app opens on, and on the phone after that.

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## The first page

A release app shows its first page right away, even without a connection. It then requests the page from your server and updates it if it has changed.

When you run `nativium build`, Nativium opens the first page of your production build and bundles the page's data with the app: the Server Component payload, or the props of a Pages Router page. It also bundles the stylesheets that the page loads. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

In the Pages Router, the app keeps the newest version of its first page, and starts with it the next time, only if the page uses `getStaticProps` and your app has no middleware and no rewrites. Otherwise it starts with the version from the build each time, because a page that `getServerSideProps`, `getInitialProps`, or middleware chose can belong to whoever was signed in.

If your first page redirects — `/` sends people to `/login`, for example — the app asks your server before it shows anything, because where the redirect goes can depend on who's signed in. Without a connection, it opens the page that the redirect led to during the build.

## What's supported

An app can use what vinext supports, including:

- dynamic and catch-all routes, `i18n` locales, `redirects`, `rewrites`, and middleware
- `error.tsx` and `not-found.tsx` in the App Router
- `_app`, `_document`, `_error`, `404`, and `500` in the Pages Router

vinext leaves some of Next.js out — webpack loaders and AMP, for example — and its support for Cache Components isn't complete. Run `vinext check` in your app to see what it uses that vinext doesn't support, or read [what vinext doesn't support](https://github.com/cloudflare/vinext#whats-not-supported-and-wont-be).

By default, the app keeps nothing from your server on the phone, so every start uses the bundled version until your server responds. If the response differs from the version on the screen, the app requests it once more to update the page, so a page that depends on who's signed in takes two requests at every start. To start with the last response instead, and to have it without a connection, send it with this header:

```
cache-control: private, max-age=0, stale-while-revalidate=86400
```

If the response has changed since the last start, the app then makes three requests: one that finds the change, one that updates the page, and one that it stores for the next start. Otherwise, it makes one.

That response then stays on the phone after someone signs out, and the next start can show it to whoever opens the app. If it belongs to an account, your app [has to handle sign-out itself](loading-data#signing-out).

Requests that your own code sends with `fetch` always go to your server.

## What's different on the phone

- The server renders no HTML for a phone, so the app renders every page itself, as a browser does after a client-side navigation.
- In the Pages Router, the app takes the attributes, the `<head>`, and the elements that `_document` adds from the first page your server sends, and it runs the classic scripts. It can't run a `<script type="module">` from there, so the build warns about one. Import that code in `_app` instead.
