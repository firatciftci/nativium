---
title: Canvas and media
---

`<canvas>`, `<video>`, and `<audio>` take the same APIs as in a browser, so libraries like Chart.js run unchanged.

## 2D canvas

`getContext("2d")` returns the whole API, including `Path2D`, filters, and `OffscreenCanvas`. Because the core draws it, a drawing looks the same on iOS and Android. As on the web, multiply the size by `devicePixelRatio` for sharp lines:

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

`webgl`, `webgl2`, and `webgpu` contexts draw on the GPU. WebGL runs on ANGLE and WebGPU on Dawn, the two libraries Chrome uses. The app includes a library only if your code asks for that kind of context.

## Video and audio

```html
<video src="/clip.mp4" poster="/clip.webp" controls playsinline></video>
```

On iOS, the file plays through AVPlayer; on Android, through ExoPlayer. With `controls`, the player shows the platform's own buttons. The `<track>` subtitles, `requestFullscreen()`, and `navigator.mediaSession` features also work.

- Autoplay needs `muted`, as it does in Chrome.
- Offer an MP4 first on iOS, which doesn't play WebM or Ogg:

  ```html
  <video controls>
    <source src="/clip.mp4" type="video/mp4" />
    <source src="/clip.webm" type="video/webm" />
  </video>
  ```

- To keep playing in the background on iOS, add `audio` to [`backgroundModes`](building-for-release#native-settings).
