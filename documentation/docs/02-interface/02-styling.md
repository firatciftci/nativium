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

## Text

Lines break where Chrome breaks them, including with `text-wrap: balance`, `text-wrap: pretty`, and `hyphens: auto`. Because the platform draws the words itself, a line can come out a little wider or narrower than in Chrome when the font is different. [Fonts](fonts) shows how to use your own.
