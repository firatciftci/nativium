---
title: Network
---

`fetch` follows the same standard as in a browser, over the platform's own networking. All requests share one cookie store and one cache.

```ts
const response = await fetch("https://api.example.com/trips");
if (!response.ok) throw new Error(`The server answered ${response.status}`);
const trips = await response.json();
```

## The app has an origin

A native app has an origin, just as a browser page does. It's the dev server while you develop, and `https://localhost` in a release build, unless you [set another one](building-for-release#the-page-origin). Two things follow:

- A relative URL such as `/api/trips` goes to that origin. A file that's bundled with the app is served from the phone.
- A request to any other origin needs CORS. If the server doesn't send the right headers, `fetch` rejects with a `TypeError`, and the console tells you why.

Cookies, redirects, and the `Referer` header follow the browser's rules, too.

## Streaming

You can read a response while it arrives:

```ts
const response = await fetch("/api/answer");
const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  output.append(value);
}
```

A request body can also be a stream. Abort a request with an `AbortController`, as you would in a browser.

## WebSocket and server-sent events

`WebSocket` and `EventSource` are complete. `EventSource` reconnects on its own after the connection drops.

`XMLHttpRequest` is there for libraries that need it. Avoid synchronous requests, which freeze the app; the app gives up on them after five seconds.
