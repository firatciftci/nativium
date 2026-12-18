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

In a long list, set `loading="lazy"`. The app loads visible images first and waits to load the others until they’re within about one screen of being visible.

## One source per image

The native app uses only `src`. It ignores `srcset`, `sizes`, and `<picture>`, which still work in the web app.

The native app decodes each image at its display size, so using one large file costs download time, not extra memory.

## Background images

`background-image` supports multiple layers of gradients and `url()` images. You can use all the `background-*` properties with these layers.

Only `content` and `@counter-style` ignore images.
