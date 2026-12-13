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

A Nuxt app has no `vite.config.ts`. `nativium dev` and `nativium build` start Nuxt themselves, and the module turns on Nuxt's `experimental.viteEnvironmentApi`, which builds the app for the phone beside the browser and the server.

## Where your code runs

The phone takes the place of the browser, but your server stays a server:

| On the phone                   | On your server                      |
| ------------------------------ | ----------------------------------- |
| pages, layouts, and components | server routes in `server/`          |
| plugins and route middleware   | Nitro plugins and server middleware |
| `useFetch` and `useAsyncData`  |                                     |

In development, the server is `nativium dev`. In a release app, it's the Nuxt app you deployed at `app.origin`, such as `node .output/server/index.mjs`. `useFetch` and `$fetch` call your server routes on that server with the same requests a browser sends.

## The first page

When you run `nativium build`, Nativium opens your app's first page against your production build and puts the server route responses that the page loads into the app. A release app shows its first page from those responses right away, even without a connection. It then asks your server again and shows the new data if it has changed. Because the build sends no cookies, a first page that depends on who is signed in shows the signed-out version until your server answers.

## What's different on the phone

- The server renders nothing for a phone, so the app renders every page itself and runs `useFetch` and `useAsyncData` for the first page as a browser does after a client-side navigation.
- Pages aren't split into chunks on the phone.
