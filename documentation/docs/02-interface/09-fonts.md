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

To bundle a font with the app so it loads offline, put the file in your public folder and use a path relative to the root, such as `/fonts/Inter.woff2`. If the font is on another origin, the app downloads it when text first needs it.

Nativium supports WOFF2, WOFF, TrueType, and OpenType files, as well as `unicode-range`, `local()`, and multiple faces per family.

## Until the font arrives

`font-display` controls what people see while a font loads. Nativium uses the same timing as Chrome:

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

Declare the ranges the font file supports, as in `font-weight: 100 900`. Then use `font-weight` to control the `wght` axis and `font-stretch` to control the `wdth` axis. Use `font-variation-settings` for any other axis. You can animate all of these axes.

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
