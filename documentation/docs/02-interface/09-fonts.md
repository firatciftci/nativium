---
title: Fonts
---

Load a font with `@font-face`, the way you would on the web:

```css
@font-face {
  font-family: Inter;
  src: url("/fonts/Inter.woff2") format("woff2");
  font-weight: 100 900;
  font-display: swap;
}

:root {
  font-family: Inter, system-ui, sans-serif;
}
```

Put the file in your public folder and point to it from the root, as in `/fonts/Inter.woff2`; it then ships inside the app and loads offline. A font on another origin is downloaded when some text first needs it.

WOFF2, WOFF, TrueType, and OpenType files work, as do `unicode-range`, `local()`, and several faces per family.

## Until the font arrives

`font-display` decides what people see while a font loads, with Chrome's timing:

| Value             | Text is invisible for | The font can still swap in |
| ----------------- | --------------------- | -------------------------- |
| `auto` or `block` | 3 s                   | at any time                |
| `swap`            | 0 s                   | at any time                |
| `fallback`        | 100 ms                | for 3.1 s                  |
| `optional`        | 100 ms                | for 100 ms                 |

If you need to wait for a font in code, use `document.fonts`:

```ts
await document.fonts.load("600 16px Inter");
```

## Variable fonts

Declare the ranges that the file covers, as in `font-weight: 100 900`. `font-weight` and `font-stretch` then move the `wght` and `wdth` axes; `font-variation-settings` reaches any other axis. All of them can be animated.

## System fonts

| Family         | iOS             | Android                |
| -------------- | --------------- | ---------------------- |
| `system-ui`    | San Francisco   | Roboto                 |
| `sans-serif`   | Helvetica       | Roboto                 |
| `serif`        | Times New Roman | Noto Serif             |
| `monospace`    | Courier         | the system's monospace |
| `ui-serif`     | New York        | Noto Serif             |
| `ui-monospace` | SF Mono         | the system's monospace |
| `ui-rounded`   | SF Pro Rounded  | none                   |

If your font lacks a character, a system font that has it supplies the glyph. Set `lang` on the page so that Chinese, Japanese, and Korean text gets the right shapes.
