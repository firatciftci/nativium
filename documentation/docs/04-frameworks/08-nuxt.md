---
title: Nuxt
---

A Nuxt app runs on iOS and Android with the same pages, composables, and server routes it has on the web. To start from the template:

```sh
pnpm create nativium my-app --template nuxt
```

If you already have an app, add `@nativium/nuxt` to its dependencies and to `modules` in `nuxt.config.ts`. The `nativium` key takes the same options as the [`nativium`](nativium-vite) plugin:

```ts
/// file: nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@nativium/nuxt"],
  nativium: {
    app: {
      name: "Todos",
      id: "com.example.todos",
      origin: "https://todos.example.com",
    },
  },
});
```

A Nuxt app has no `vite.config.ts`. Both `nativium dev` and `nativium build` start Nuxt for you. The module enables Nuxt's `experimental.viteEnvironmentApi` so Nuxt can build the app for the phone alongside the browser and server builds.

## Where your code runs

The phone runs the code that normally runs in the browser. Server routes still run on your server:

| On the phone                   | On your server                      |
| ------------------------------ | ----------------------------------- |
| pages, layouts, and components | server routes in `server/`          |
| plugins and route middleware   | Nitro plugins and server middleware |
| `useFetch` and `useAsyncData`  |                                     |

In development, `nativium dev` runs the server. A release app connects to the Nuxt server you deployed at `app.origin`. For example, you can run that server with `node .output/server/index.mjs`.

In both cases, `useFetch` and `$fetch` send the same requests to your server routes as a browser would.

If you serve your app under a base path, such as `/shop`, the native app follows the same setting. It opens on the first page under that path, and its links and files keep the addresses they have on the web.

## The first page

A release app displays its first page immediately, even without a connection. It uses server route responses bundled with the app, then requests the data again from your server and updates the page if the data has changed.

When you run `nativium build`, Nativium opens the first page of your production build and bundles the server route responses that the page loads. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

By default, the app keeps nothing from your server on the phone, so every start uses the bundled version until your server responds. If the response differs from the version on the screen, the app requests it once more to update the page, so a page that depends on who's signed in takes two requests at every start. To start with the last response instead, and to have it without a connection, send it with this header:

```
cache-control: private, max-age=0, stale-while-revalidate=86400
```

The second request then happens only when the response has changed since the last start.

That response then stays on the phone after someone signs out, and the next start can show it to whoever opens the app. If it belongs to an account, your app [has to handle sign-out itself](loading-data#signing-out).

This covers the requests that a `useFetch` or `useAsyncData` handler sends before its first `await`. Any other `$fetch` or `fetch` always goes to your server.

## What's different on the phone

- The app renders every page on the phone, not on the server. On the first page, the app runs `useFetch` and `useAsyncData` the same way a browser does after a client-side navigation.
