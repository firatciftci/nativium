---
title: Astro
---

The same pages, islands, and server routes that your Astro app has on the web also run on iOS and Android. To start from the template:

```sh
pnpm create nativium my-app --template astro
```

If you already have an app, add `@nativium/astro` to its dependencies and put `nativium()` from it in the integrations of `astro.config.mjs`. It takes the same options as the [`nativium`](nativium-vite) plugin:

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

The phone takes the place of the browser, but your server stays a server:

| On the phone                         | On your server               |
| ------------------------------------ | ---------------------------- |
| islands (components with `client:*`) | pages and layouts (`.astro`) |
|                                      | endpoints and middleware     |

In development, the server is `nativium dev`. In a release app, it's the Astro app you deployed at `app.origin`, such as `node dist/server/entry.mjs`. The app asks that server for each page's HTML with the same request a browser sends, and it hydrates the page's islands with the components the build put into the app.

## Static sites

Static output, which is Astro's default, works without an adapter. In `astro.config.mjs`, leave out `output` and `adapter`, then set `app.origin` to the site where you host `dist/`. The app loads each page's prebuilt HTML from there. The first page ships inside the app, as it does with a server.

## The first page

When you run `nativium build`, Nativium opens your app's first page against your production build and puts into the app the HTML and stylesheets that the page loads. A release app shows its first page from them right away, even without a connection. It then asks your server again and shows the new page if it has changed. Because the build sends no cookies, a first page that depends on who is signed in shows the signed-out version until your server answers.

## What's different on the phone

- A link to another page loads that page from your server and starts the app on it, the way a browser does when it follows a link.
- `nativium dev` turns off Astro's dev toolbar.
