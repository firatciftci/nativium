---
title: Astro
---

The same pages, islands, and server routes that your Astro app has on the web also run on iOS and Android. To start from the template:

```sh
pnpm create nativium my-app --template astro
```

If you already have an app, add `@nativium/astro` to its dependencies. Add `nativium()` from that package to the list of integrations in `astro.config.mjs`. The integration takes the same options as the [`nativium`](nativium-vite) plugin:

```js
/// file: astro.config.mjs
import node from "@astrojs/node";
import react from "@astrojs/react";
import nativium from "@nativium/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [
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

An Astro app has no `vite.config.ts`. `nativium dev` and `nativium build` start Astro themselves.

## Where your code runs

The phone runs the code that would run in a browser. Server-side code still runs on your server:

| On the phone                         | On your server               |
| ------------------------------------ | ---------------------------- |
| islands (components with `client:*`) | pages and layouts (`.astro`) |
|                                      | endpoints and middleware     |

In development, `nativium dev` runs the server. In a release app, the server is the Astro app you deployed at `app.origin`, for example by running `node dist/server/entry.mjs`.

The app requests each page's HTML from that server just as a browser would. It then hydrates the page's islands with the components bundled into the app at build time.

## Static sites

Static output is Astro's default and works without an adapter. In `astro.config.mjs`, leave out `output` and `adapter`, then set `app.origin` to the site where you host `dist/`.

The app loads each page's prebuilt HTML from that site. The first page ships inside the app, just as it does with server-rendered output.

## The first page

A release app shows the first page immediately, even without a connection. It then requests the page from your server and updates it if it has changed.

When you run `nativium build`, Nativium opens the first page of your production build and bundles the HTML and stylesheets it loads into the app. The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

## What's different on the phone

- A link to another page loads that page from your server and starts the app on it, the way a browser does when it follows a link.
- `nativium dev` turns off Astro's dev toolbar.
