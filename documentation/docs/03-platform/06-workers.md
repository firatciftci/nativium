---
title: Workers
---

A Web Worker runs your code on a separate thread, so the app keeps scrolling and drawing while it works. The syntax is Vite's:

```ts
/// file: src/search.ts
const worker = new Worker(new URL("./search-worker.ts", import.meta.url), {
  type: "module",
});

worker.addEventListener("message", ({ data }) => show(data));
worker.postMessage("lisbon");
```

```ts
/// file: src/search-worker.ts
addEventListener("message", ({ data }) => {
  postMessage(search(data));
});
```

On a phone, each worker gets its own thread and JavaScript engine. Workers can start offline because the build bundles their scripts with the app.

## What a worker has

A worker has no DOM, but it can use the following:

- `fetch`, `WebSocket`, `EventSource`, and streams
- `indexedDB` and `caches`, with the same data as the page
- `OffscreenCanvas`, `createImageBitmap()`, and WebGPU
- `crypto`, `TextEncoder`, `URL`, timers, and workers of its own

The [web API support](web-api-support#workers) page lists everything a worker has.

## Sending data

`postMessage()` copies what you send, including dates, maps, files, and typed arrays. If you put a buffer in the transfer list, ownership moves to the receiver, but the app still copies the bytes. Send large buffers once, not on every frame.

`MessageChannel` connects two workers directly, and `BroadcastChannel` reaches all of them.

## Sharing memory

As in Chromium, `SharedArrayBuffer` and `Atomics` work when the app is cross-origin isolated. To isolate the app, serve its document with these two headers:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp` or `credentialless`

Nativium reads the headers from your Vite config. It uses `server.headers` in development and `preview.headers` in a release build. (The web build gets the same headers when you serve it.)

Vite's `preview.headers` defaults to `server.headers`, so one declaration covers both development and release:

```ts
/// file: vite.config.ts
export default defineConfig({
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  plugins: [svelte(), nativium()],
});
```

If your framework sets response headers in server code, for example with SvelteKit's `setHeaders`, declare them in the Vite config as well. Nativium doesn't read these two headers from your server.

In an isolated app, `crossOriginIsolated` is `true`, and `postMessage()` shares a `SharedArrayBuffer` with a worker instead of copying it. Without the headers, `SharedArrayBuffer` is `undefined`, as it is in Chromium.

A worker can block in `Atomics.wait()`. The main thread can't block, so use `Atomics.waitAsync()` there instead.

## Limits

- Nativium doesn't support `SharedWorker` or service workers.
- A worker's network and storage requests pass through the main thread. If the main thread is busy, responses are delayed.
- Workers support only the parts of `Intl` that Hermes provides, not [the rest](internationalization).
- A worker can call a [native module](native-modules#in-a-worker) only if the module allows it.
