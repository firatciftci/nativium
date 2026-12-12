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

On a phone, each worker gets its own thread and JavaScript engine. Because the build bundles the script with the app, a worker starts offline.

## What a worker has

A worker has no DOM, but it has the rest of what you'd expect:

- `fetch`, `WebSocket`, `EventSource`, and streams
- `indexedDB` and `caches`, with the same data as the page
- `OffscreenCanvas`, `createImageBitmap()`, and WebGPU
- `crypto`, `TextEncoder`, `URL`, timers, and workers of its own

The [web API support](web-api-support#workers) page lists everything a worker has.

## Sending data

`postMessage()` copies what you send, including dates, maps, files, and typed arrays. `MessageChannel` connects two workers directly, and `BroadcastChannel` reaches all of them.

A buffer in the transfer list moves to the other side, but the app still copies its bytes. Send large buffers once, not on every frame.

## Limits

- `SharedWorker`, service workers, and `SharedArrayBuffer` don't exist.
- A worker's requests to the network and to storage pass through the main thread. If that thread is busy, the answers arrive late.
- `Intl` has only the parts that Hermes has, without [the rest](internationalization).
- A worker can call a [native module](native-modules#in-a-worker) only if the module allows it.
