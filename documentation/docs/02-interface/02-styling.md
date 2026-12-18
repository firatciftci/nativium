---
title: Styling
---

You style an app with CSS by importing a stylesheet, adding a `class`, or setting `style`:

```css
.card {
  container-type: inline-size;
  display: grid;
  gap: 1rem;
  padding: 1rem;
  border-radius: 1rem;
  background: light-dark(white, #1b1f1e);

  &:has(img) {
    grid-template-columns: 6rem 1fr;
  }
}
```

When you import a stylesheet, it goes into `document.head` as a `<style>` element in development or a `<link rel="stylesheet">` in a release build. As on the web, you can find the stylesheet in `document.styleSheets`, edit it through the CSSOM, and view it in the inspector.

Nativium has no style objects or properties of its own. The core parses your stylesheets, matches selectors, and applies the cascade in the usual order: layers, specificity, and source order. `getComputedStyle()` returns the values the core computed, formatted the same way as in Chrome.

## What's supported

The core supports most of what Chromium ships, including grid, flexbox, container queries, nesting, `:has()`, cascade layers, `@property`, scroll snap, masks, filters, and floats. These lists are generated from the core and show exactly what it supports:

- [CSS properties](css-properties)
- [CSS selectors](css-selectors)
- [At-rules and queries](css-at-rules)

When you use something the core can't apply yet, the build tells you:

```
math-style: compact is not supported on iOS and Android yet, so the native app ignores it, while the web build still applies it.
```

It checks your stylesheets and the `style` attributes in your components, but not `node_modules`. [Compiler warnings](compiler-warnings) explains each message.

## Default styles

The core starts from Chromium's own stylesheet. An `<h1>` is bold, a `<ul>` has bullets, and a `<button>` looks like a button until you style it.

Text without a `font-family` defaults to Times, just as in Chrome. To use the system font instead:

```css
:root {
  font-family: system-ui;
}
```

## Dark mode

`prefers-color-scheme` follows the system setting. To enable dark mode for the page, form controls, and `light-dark()`, opt in as you would on the web:

```css
:root {
  color-scheme: light dark;
}
```

## Platform styles

To apply styles by platform, use the custom media queries `--ios`, `--android`, `--native`, and `--web`. The Nativium plugin defines them for you:

```css
.toolbar {
  padding-block: 0.5rem;
}

@media (--ios) {
  .toolbar {
    backdrop-filter: blur(20px);
  }
}

@media (--web) {
  .toolbar {
    position: sticky;
    top: 0;
  }
}
```

The native build keeps one stylesheet for both phones. The core evaluates each query on the device, so the platform styles apply from the first frame.

The web build turns `--web` into a query that always matches and the other three into queries that never match.

As with the [platform constants](web-apis#checking-the-platform), use platform queries as a last resort. A feature query, a container query, or a native component usually fits better.

## Platform colors and text styles

On iOS, WebKit's semantic colors and text styles work the way they do in Safari. A `-apple-system-*` color (such as `-apple-system-label` or `-apple-system-secondary-grouped-background`) follows the element's color scheme and the Increase Contrast setting. `font: -apple-system-body` and the other text styles (such as `-apple-system-headline` and `-apple-system-title1`) follow the user's text size setting.

Chrome doesn't recognize these keywords, so put them in an `--ios` query:

```css
@media (--ios) {
  .note {
    color: -apple-system-secondary-label;
    font: -apple-system-footnote;
  }
}
```

On Android, Material's color roles are custom properties on `:root`. They have the same names that Material's web components use, such as `--md-sys-color-primary` and `--md-sys-color-surface-container`.

On Android 12 and later, the colors come from the user's wallpaper. Earlier versions use Material's baseline colors. Each color follows the element's color scheme, so a page that sets `color-scheme: light dark` gets the dark colors in dark mode.

Provide fallback colors for iOS and the web:

```css
.button {
  background: var(--md-sys-color-primary, #6750a4);
  color: var(--md-sys-color-on-primary, white);
}
```

## Tailwind

Because Tailwind generates CSS, it works on a phone the same way it does in a browser. Put its plugin before `nativium`...

```ts
/// file: vite.config.ts
import { nativium } from "@nativium/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tailwindcss(), nativium()] });
```

Then import it in a stylesheet:

```css
/* file: src/app.css */
@import "tailwindcss";
```

To get variants and colors for each platform, import the Nativium preset after Tailwind:

```css
/* file: src/app.css */
@import "tailwindcss";
@import "@nativium/core/tailwind.css";
```

The preset adds the `ios:`, `android:`, `native:`, and `web:` variants. Each uses the corresponding platform media query.

The preset also adds theme colors that match each platform's semantic colors. The `ios-*` colors (such as `text-ios-label` and `bg-ios-grouped-background`) use WebKit's `-apple-system-*` keywords. The `md-*` colors (such as `bg-md-primary` and `text-md-on-surface`) use Material's `--md-sys-color-*` properties.

The preset is plain CSS that uses only Tailwind's `@custom-variant` and `@theme` directives.

## Text

Nativium uses the same line-breaking rules as Chrome, including for `text-wrap: balance`, `text-wrap: pretty`, and `hyphens: auto`. The platform draws the text, so if the font differs from Chrome's, a line can be slightly wider or narrower. [Fonts](fonts) shows how to use your own fonts.
