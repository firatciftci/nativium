---
title: Images
---

An `<img>` is a native image view that follows the browser's rules for size, `object-fit`, and loading:

```html
<img
  src="/photos/lisbon.webp"
  alt="Lisbon at dusk"
  width="1600"
  height="1000"
  loading="lazy"
/>
```

PNG, JPEG, GIF, WebP, and SVG work on both platforms. An image in your public folder, or one you import, ships inside the app and loads offline. Any other URL is downloaded and cached.

## Reserve the space

Set `width` and `height` on every image so that the browser reserves its space before it loads and the content below doesn't jump. CSS can still resize it:

```css
img {
  width: 100%;
  height: auto;
}
```

## Load late

In a long list, set `loading="lazy"`. The app waits until the image is within about one screen of being visible. Images people can see load first.

## One source per image

On a phone, only `src` counts. `srcset`, `sizes`, and `<picture>` still work in the web app, but the native app ignores them. It decodes every image at the size it's shown, so one large file costs download time, not memory.

## Background images

`background-image` takes gradients and `url()` images, in several layers, with every `background-*` property. The only place that ignores images is `content`, along with `@counter-style`.
