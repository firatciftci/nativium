---
title: Loading data in SvelteKit
---

Server and universal `load` functions, streamed promises, `invalidate`, and `depends` work in the native app the same way they do in a browser.

## From your server

When someone opens a page that has a server `load`, the app asks your server for the page's `__data.json`. A browser does this only after its first page. The app does it for the first page too, which is why the first screen waits for your server.

A page with `export const prerender = true` doesn't wait, since the build puts its data in the app.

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

- The app asks the server first, and if the request fails, it uses the data it stored last time.
- With `stale-while-revalidate`, the first screen doesn't wait at all; it shows the stored data and updates when the server answers.

The app stores the 50 most recent responses and deletes them when a new version of the app starts. SvelteKit sends `no-store` by default, so nothing is stored unless you ask. Leave it that way for data that someone shouldn't see after signing out.

## From other servers

In a universal `load`, `fetch` runs on the phone, and a relative URL goes to your server. A request to another origin needs [CORS](network#the-app-has-an-origin).
