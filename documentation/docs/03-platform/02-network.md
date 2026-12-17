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

## WebRTC

`RTCPeerConnection` connects to browsers and to other apps. It runs on libwebrtc at the revision Chrome ships, so offers, answers, and ICE behave the way they do in Chrome. The app includes libwebrtc only if your code uses `RTCPeerConnection`.

```ts
const peer = new RTCPeerConnection({
  iceServers: [{ urls: "stun:stun.example.com" }],
});
const channel = peer.createDataChannel("chat");
channel.onmessage = (event) => console.log(event.data);
```

Data channels, transceivers, `getStats()`, DTMF, and `RTCPeerConnection.generateCertificate()` all work. `getCapabilities()`, `setCodecPreferences()`, the header extension methods on transceivers, and `jitterBufferTarget` work as well. Senders, receivers, and `peer.sctp` have a `transport` (an `RTCDtlsTransport` whose `iceTransport` reports its state, gathering state, and selected candidate pair, as it does in Chrome). A remote track plays in a `<video>` or `<audio>` element through `srcObject`. Remote audio stays silent until an element plays it, as in a browser. To send the camera or the microphone, add the tracks from `navigator.mediaDevices.getUserMedia()`, which requests permission the first time, as a browser does. To send something you draw, capture a canvas with `canvas.captureStream()`.
