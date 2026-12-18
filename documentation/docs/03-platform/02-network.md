---
title: Network
---

`fetch` follows the same standard as in a browser and uses the platform's native networking stack. All requests share one cookie store and one cache.

```ts
const response = await fetch("https://api.example.com/trips");
if (!response.ok) throw new Error(`The server answered ${response.status}`);
const trips = await response.json();
```

## The app has an origin

A native app has an origin, just as a browser page does. During development, the app uses the dev server's origin. In a release build, the origin is `https://localhost` unless you [set another one](building-for-release#the-page-origin).

The app's origin determines how requests work:

- A relative URL such as `/api/trips` resolves against the app's origin. The phone serves files bundled with the app.
- A request to any other origin needs CORS. If the server doesn't send the right headers, `fetch` rejects with a `TypeError`, and the console tells you why.

Cookies, redirects, and the `Referer` header follow the browser's rules, too.

## Streaming

You can read a response as it arrives:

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

Nativium fully supports `WebSocket` and `EventSource`. `EventSource` reconnects automatically after the connection drops.

`XMLHttpRequest` is available for libraries that need it. Avoid synchronous requests. They freeze the app and time out after five seconds.

## WebRTC

`RTCPeerConnection` connects to browsers and other apps. It uses the same revision of libwebrtc that Chrome ships, so offers, answers, and ICE behave as they do in Chrome. The app includes libwebrtc only if your code uses `RTCPeerConnection`.

```ts
const peer = new RTCPeerConnection({
  iceServers: [{ urls: "stun:stun.example.com" }],
});
const channel = peer.createDataChannel("chat");
channel.onmessage = (event) => console.log(event.data);
```

Nativium supports data channels, transceivers, `getStats()`, DTMF, and `RTCPeerConnection.generateCertificate()`. It also supports `getCapabilities()`, `setCodecPreferences()`, the header extension methods on transceivers, and `jitterBufferTarget`.

Senders, receivers, and `peer.sctp` each have a `transport` of type `RTCDtlsTransport`. As in Chrome, its `iceTransport` reports its state, gathering state, and selected candidate pair.

To play a remote track, use `srcObject` on a `<video>` or `<audio>` element. Remote audio stays silent until an element plays it, as in a browser.

To send video from the camera or audio from the microphone, add the tracks from `navigator.mediaDevices.getUserMedia()`. As in a browser, this method requests permission the first time you call it. To send something you draw, capture a canvas with `canvas.captureStream()`.
