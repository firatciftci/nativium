---
title: At-rules and queries
---

On a device, media queries respond to the device itself: `width` and `height` track the viewport in points on iOS and dp on Android, `prefers-color-scheme` follows the system appearance, and `prefers-reduced-motion` follows the system setting. When any of these change, for example when the device rotates, the core restyles the matching rules.

The core skips any at-rule it doesn't apply, along with everything inside it, so those rules take effect only in the web build.

<!-- generated: css-at-rules -->

## At-rules

The core applies these at-rules:

`@-webkit-keyframes`, `@container`, `@font-face`, `@font-feature-values`, `@font-palette-values`, `@keyframes`, `@layer`, `@media`, `@namespace`, `@page`, `@position-try`, `@property`, `@starting-style`, `@supports`

The core skips these at-rules and every rule inside them:

`@counter-style`, `@function`, `@import`, `@scope`, `@view-transition`

## Media queries

Media queries support these features:

`-webkit-device-pixel-ratio`, `-webkit-transform-3d`, `any-hover`, `any-pointer`, `aspect-ratio`, `color`, `color-gamut`, `color-index`, `device-aspect-ratio`, `device-height`, `device-width`, `display-mode`, `dynamic-range`, `forced-colors`, `grid`, `height`, `horizontal-viewport-segments`, `hover`, `monochrome`, `orientation`, `overflow-block`, `overflow-inline`, `pointer`, `prefers-color-scheme`, `prefers-contrast`, `prefers-reduced-motion`, `prefers-reduced-transparency`, `resolution`, `scan`, `scripting`, `update`, `vertical-viewport-segments`, `width`

## Container queries

Container queries support these features:

`aspect-ratio`, `block-size`, `height`, `inline-size`, `orientation`, `width`

Container queries don't support these features:

`scrollable`, `scrolled`, `snapped`, `stuck`

<!-- end generated -->
