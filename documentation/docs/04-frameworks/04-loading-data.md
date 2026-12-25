---
title: Loading data in SvelteKit
---

Server and universal `load` functions, streamed promises, `invalidate`, and `depends` work in the native app the same way they do in a browser.

## From your server

When someone opens a page with a server `load`, the app requests the page's `__data.json` from your server. A browser makes this request only for pages after the first, but the app makes it for the first page too.

In a release app, the first page appears right away, even without a connection. When you run `nativium build`, Nativium opens the first page against your production build and bundles the `__data.json` it loads with the app. The app shows the page using the bundled data, then requests fresh data from your server and updates the page if the data has changed.

The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

A page with `export const prerender = true` doesn't wait for your server either, since the build bundles the page's data with the app.

## Offline data

Without a connection, a page with a server `load` shows `+error.svelte`. To keep it working, let the app store its data with a `cache-control` header:

```ts
/// file: src/routes/todos/+page.server.ts
import type { PageServerLoad } from "./$types";
import { db } from "$lib/server/db";

export const load: PageServerLoad = async ({ setHeaders }) => {
  setHeaders({
    "cache-control": "private, max-age=0, stale-while-revalidate=86400",
  });
  return { todos: await db.todos.list() };
};
```

- The app asks the server first. If the request fails, it uses the data it stored last time.
- With `stale-while-revalidate`, the first screen shows the stored data right away and updates when the server responds.

By default, SvelteKit sends `no-store`, so the app doesn't store any responses. Keep this default for data that someone shouldn't see after signing out.

The app never stores an error, a page where it expects data (such as a sign-in page), or a response that was redirected to another origin.

If you enable caching, the app stores the 50 most recent responses and deletes them when a new version of the app starts.

## From other servers

In a universal `load`, `fetch` runs on the phone, and a relative URL goes to your server. A request to another origin needs [CORS](network#the-app-has-an-origin).
