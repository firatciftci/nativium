---
title: Canvas and media
---

`<canvas>`, `<video>`, and `<audio>` support the same APIs as in a browser, so libraries like Chart.js run unchanged.

## 2D canvas

`getContext("2d")` returns the full canvas API, including `Path2D`, filters, and `OffscreenCanvas`. The core renders the canvas, so drawings look the same on iOS and Android.

As on the web, multiply the canvas width and height by `devicePixelRatio` for sharp lines:

```ts
const canvas = document.querySelector("canvas")!;
canvas.width = canvas.offsetWidth * devicePixelRatio;
canvas.height = canvas.offsetHeight * devicePixelRatio;

const context = canvas.getContext("2d")!;
context.scale(devicePixelRatio, devicePixelRatio);
context.roundRect(16, 16, 120, 80, 12);
context.fill();
```

## WebGL and WebGPU

`webgl`, `webgl2`, and `webgpu` contexts draw on the GPU. Nativium uses the same libraries as Chrome: ANGLE for WebGL and Dawn for WebGPU. Your app includes each library only if your code requests the corresponding context.

## Video and audio

```html
<video src="/clip.mp4" poster="/clip.webp" controls playsinline></video>
```

Video and audio play through AVPlayer on iOS and ExoPlayer on Android. Set `controls` to show the platform's own playback buttons. You can also use `<track>` for subtitles, `requestFullscreen()`, and `navigator.mediaSession`.

- Autoplay needs `muted`, as it does in Chrome.
- If a `<track>` comes from another origin, such as your API server, set `crossorigin` on the `<video>` or `<audio>` element, and allow your app's origin on that server with CORS. Without `crossorigin`, the track doesn't load, as in a browser.
- Offer an MP4 first on iOS, which doesn't play WebM or Ogg:

  ```html
  <video controls>
    <source src="/clip.mp4" type="video/mp4" />
    <source src="/clip.webm" type="video/webm" />
  </video>
  ```

- To keep playing in the background on iOS, add `audio` to [`backgroundModes`](building-for-release#native-settings).
