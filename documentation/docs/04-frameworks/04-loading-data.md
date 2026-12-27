---
title: Loading data in SvelteKit
---

Server and universal `load` functions, streamed promises, `invalidate`, and `depends` work in the native app the same way they do in a browser.

## From your server

When someone opens a page with a server `load`, the app requests the page's `__data.json` from your server. A browser makes this request only for pages after the first, but the app makes it for the first page too.

In a release app, the first page appears right away, even without a connection. When you run `nativium build`, Nativium opens the first page against your production build and bundles the `__data.json` it loads with the app. The app shows the page using the bundled data, then requests fresh data from your server and updates the page if the data has changed.

The build sends no cookies, so if the first page depends on who's signed in, the app shows the signed-out version until your server responds.

A page with `export const prerender = true` doesn't wait for your server either, since the build bundles the page's data with the app.

The build also bundles what a universal `load` on the first page fetches from your own routes, such as `/api/items`. The app updates the page the same way once your server responds. This covers `GET` requests made with the `fetch` that `load` receives, as long as they set no header other than `accept`. Any other request always goes to your server, so the page waits for it and doesn't open without a connection.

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
- With `stale-while-revalidate`, the first screen shows the stored data right away and updates when the server responds. After the number of seconds you set, the first screen shows the bundled data instead.

The app stores a page's data only if its `cache-control` has both `private` and `stale-while-revalidate`. By default, SvelteKit sends `no-store`, so the app keeps nothing from your server. Each start then uses the data that `nativium build` bundled for the first page until your server responds. The build sends no cookies, so if the first page depends on who's signed in, that's the signed-out version.

If the response differs from the data on the screen, the app requests it once more to update the page. Data that depends on who's signed in therefore takes two requests at every start. If the app stores it, the second request happens only when the data has changed since the last start.

The app never stores an error, a page where it expects data (such as a sign-in page), a response that was redirected to another origin, or the response to a request with an `Authorization` header.

If you enable caching, the app stores the 50 most recent responses and deletes them when a new version of the app starts.

### Signing out

The app doesn't know when someone signs out. If you send the header for data that belongs to an account, that data stays on the phone, and the next start can show it to whoever opens the app, even after they sign out or switch accounts. Your app has to prevent that in one of these ways:

- Send the header only for data that everyone may see, and leave `no-store` on the rest.
- After sign-out, request each stored page's data again, and have your server answer with status 401, or with status 200 and `no-store`. The app then deletes what it stored for that page. Don't answer with a redirect to a sign-in page, because the app may keep what it stored.

## From other servers

In a universal `load`, `fetch` runs on the phone, and a relative URL goes to your server. A request to another origin needs [CORS](network#the-app-has-an-origin).
