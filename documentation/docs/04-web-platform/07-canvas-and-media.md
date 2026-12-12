---
title: Canvas and media
---

`<canvas>`, `<video>`, and `<audio>` work on iOS and Android with the same APIs as in the browser, so libraries such as Chart.js and signature_pad run unchanged.

## Canvas

`getContext("2d")` returns a full `CanvasRenderingContext2D`. Because the core draws it with tiny-skia on every platform and in the headless host, a drawing comes out the same everywhere. The same goes for paths and `Path2D`, transforms, clipping, gradients and patterns, every composite mode, shadows, `filter`, `getImageData` and `putImageData`, `isPointInPath`, `roundRect`, and `reset()`:

```svelte
<script lang="ts">
  import type { Attachment } from "svelte/attachments";

  const draw: Attachment<HTMLCanvasElement> = (canvas) => {
    const ratio = window.devicePixelRatio;
    canvas.width = canvas.offsetWidth * ratio;
    canvas.height = canvas.offsetHeight * ratio;
    const ctx = canvas.getContext("2d");
    ctx?.scale(ratio, ratio);
    ctx?.fillRect(10, 10, 80, 40);
  };
</script>

<canvas {@attach draw}></canvas>
```

As in the browser, `width` and `height` set the size of the bitmap. Because CSS sets the size of the box, scale the bitmap by `devicePixelRatio` for sharp lines. The bitmap fills the box according to `object-fit` and `object-position`.

Text uses the same fonts as HTML text, including `@font-face` fonts, with the platform's own text engine shaping it. `measureText` returns full `TextMetrics`.

`drawImage` takes an `<img>`, another canvas, an `OffscreenCanvas`, an `ImageBitmap`, or a `<video>` (which draws its current frame). `toDataURL` and `toBlob` encode PNG and JPEG. `createImageBitmap` and `OffscreenCanvas` work on the main thread and in workers, and `transferControlToOffscreen` hands a canvas to a worker that draws into it.

`getContext("webgl")` and `getContext("webgl2")` return a WebGL 1 or WebGL 2 context. They run on ANGLE, the same GL layer Chrome uses, over Metal on iOS and over the device's GLES on Android. They report the same version strings and extensions as Safari on iOS and Chrome on Android. An app links the GL library only when its code calls `getContext` with a WebGL type or uses the WebGL classes. If the build can't find ANGLE, it warns, and `getContext` returns `null` as it does in a browser without WebGL.

## Video and audio

`<video>` and `<audio>` play with AVPlayer on iOS and Media3 ExoPlayer on Android:

```svelte
<video src="/media/clip.mp4" poster="/media/poster.jpg" controls playsinline
></video>
<audio src="/media/tone.mp3" controls></audio>
```

The elements implement `HTMLMediaElement`: source selection from `src` or `<source>` children, `play()` and its promise, `pause()`, seeking, `loop`, `muted`, `volume`, `playbackRate`, `buffered`, `seekable`, `readyState`, `networkState`, and `error`. They fire events in the order Chromium fires them (the tests check this against recordings from Chromium).

`controls` shows the platform's own player controls. Calling `requestFullscreen()` on a video makes it fill the screen like any other element. The platform player's own fullscreen button does the same through `document.fullscreenElement` and `fullscreenchange`. `requestVideoFrameCallback` calls back once per new frame.

Autoplay follows Chromium's policy: `autoplay` and `play()` work without a user gesture only when the element is muted. `new Audio(url)` plays without being added to the page.

`canPlayType` reports what the platform can play. Because iOS doesn't play WebM or Ogg, list an MP4 source first when you also offer WebM:

```svelte
<video controls>
  <source src="/media/clip.mp4" type="video/mp4" />
  <source src="/media/clip.webm" type="video/webm" />
</video>
```

To keep audio playing when the app goes to the background on iOS, add `audio` to `UIBackgroundModes` in the app's `Info.plist`.

## Differences

- `<track>` subtitles and `textTracks` aren't supported yet
- `navigator.mediaSession` doesn't exist yet
