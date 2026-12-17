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

A stylesheet that your code imports goes into `document.head`, as it does on the web: a `<style>` element in development and a `<link rel="stylesheet">` in a release build, so that `document.styleSheets`, CSSOM edits, and the inspector can see it.

There are no style objects and no properties of our own. The core parses your stylesheets, matches the selectors, and runs the cascade in the order you already know: layers, specificity, and source order. `getComputedStyle()` returns what the core computed, written the way Chrome writes it.

## What's supported

The core covers most of what Chromium ships: grid, flexbox, container queries, nesting, `:has()`, cascade layers, `@property`, scroll snap, masks, filters, floats, and the rest. These lists are generated from the core, so they're always exact:

- [CSS properties](css-properties)
- [CSS selectors](css-selectors)
- [At-rules and queries](css-at-rules)

When you use something the core can't apply yet, the build tells you:

```
math-style: compact is not supported on iOS and Android yet, so the native app ignores it, while the web build still applies it.
```

It checks your stylesheets and the `style` attributes in your components, but not `node_modules`. [Compiler warnings](compiler-warnings) explains each message.

## Default styles

The core starts from Chromium's own stylesheet. An `<h1>` is bold, a `<ul>` has bullets, and a `<button>` looks like a button until you style it. Text without a `font-family` is set in Times, the same as in Chrome. To use the system font, ask for it:

```css
:root {
  font-family: system-ui;
}
```

## Dark mode

`prefers-color-scheme` follows the system. To give the page, the form controls, and `light-dark()` a dark version, opt in the way you would on the web:

```css
:root {
  color-scheme: light dark;
}
```

## Platform styles

To style one platform, use the custom media queries `--ios`, `--android`, `--native`, and `--web`. You don't declare them yourself, because the Nativium plugin defines them:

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

The native build keeps one stylesheet for both phones. Because the core evaluates each query on the device, the first frame already has the right styles. The web build turns `--web` into a query that always matches and the other three into queries that never match. As with the [platform constants](web-apis#checking-the-platform), reach for these last, because a feature query, a container query, or a native component usually fits better.

## Platform colors and text styles

On iOS, WebKit's semantic colors and text styles work the way they do in Safari. A `-apple-system-*` color (such as `-apple-system-label` or `-apple-system-secondary-grouped-background`) follows the element's color scheme and the Increase Contrast setting. `font: -apple-system-body` and the other text styles (such as `-apple-system-headline` and `-apple-system-title1`) follow the text size the user picked. Chrome doesn't know these keywords, so you need to put them in an `--ios` query:

```css
@media (--ios) {
  .note {
    color: -apple-system-secondary-label;
    font: -apple-system-footnote;
  }
}
```

On Android, Material's color roles are custom properties on `:root`, with the names that Material's web components use (`--md-sys-color-primary`, `--md-sys-color-surface-container`, and the rest). On Android 12 and later, the colors come from the user's wallpaper. Earlier versions get Material's baseline colors. Because each one follows the element's color scheme, a page that sets `color-scheme: light dark` gets the dark colors in dark mode. Give them a fallback for iOS and the web:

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

...and import it in a stylesheet:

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

It adds the `ios:`, `android:`, `native:`, and `web:` variants, which use the queries above, and theme colors that match each platform's semantic colors. The `ios-*` colors (such as `text-ios-label` and `bg-ios-grouped-background`) use WebKit's `-apple-system-*` keywords. Material's `--md-sys-color-*` properties set the `md-*` colors (such as `bg-md-primary` and `text-md-on-surface`). The preset is plain CSS that uses only Tailwind's `@custom-variant` and `@theme` directives.

## Text

Lines break where Chrome breaks them, including with `text-wrap: balance`, `text-wrap: pretty`, and `hyphens: auto`. Because the platform draws the words itself, a line can come out a little wider or narrower than in Chrome when the font is different. [Fonts](fonts) shows how to use your own.
