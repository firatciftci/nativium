---
title: Compiler warnings
---

The Vite plugin warns when a component uses something that works on the web but not on iOS and Android, so that you find the difference while you build rather than on a device. A warning never stops the build; it's about behavior that the web build keeps.

### Unsupported CSS

The plugin checks every declaration in a component's `<style>` block, and the static text of its `style` attributes, against the [supported properties](css-properties). It also checks selectors, at-rules, media features, and container features against the [supported selectors](css-selectors) and [at-rules and queries](css-at-rules). The same checks run on the CSS that your `.css` files compile to, Tailwind's output included. Custom properties and declarations that use `var()` don't warn, since they aren't known until the cascade runs. Properties that Chromium doesn't ship don't warn either, because the web build ignores them.

<!-- generated: warning-unsupported-css -->

```
{feature} is not supported on iOS and Android yet, so the native app ignores it, while the web build still applies it.
```

These selectors warn:

`::checkmark`, `::details-content`, `::grammar-error`, `::interest-button`, `::picker-icon`, `::picker()`, `::search-text`, `::spelling-error`, `::target-text`, `:autofill`, `:buffering`, `:current`, `:future`, `:interest-source`, `:interest-target`, `:muted`, `:navigation-source`, `:past`, `:paused`, `:picture-in-picture`, `:playing`, `:seeking`, `:stalled`, `:visited`, `:volume-locked`, `:xr-overlay`

These at-rules warn:

`@counter-style`, `@function`

These container features warn:

`(scrollable)`, `(scrolled)`, `(snapped)`, `(stuck)`

Declarations inside these at-rules never warn:

`@font-face`, `@font-feature-values`, `@font-palette-values`, `@property`, `@counter-style`, `@page`

<!-- end generated -->

### Unsupported HTML

In a component's markup, the plugin checks each element against the [supported elements](html-elements), along with its attributes and static attribute values. An attribute with a dynamic value is checked only by name.

<!-- generated: warning-unsupported-html -->

```
{feature} is not supported on iOS and Android yet, so the native app treats it as unknown, while the web build still supports it.
```

These elements warn:

`<camera>`, `<fencedframe>`, `<frame>`, `<frameset>`, `<install>`, `<marquee>`, `<annotation>`, `<annotation-xml>`, `<maction>`, `<math>`, `<merror>`, `<mfrac>`, `<mi>`, `<mmultiscripts>`, `<mn>`, `<mo>`, `<mover>`, `<mpadded>`, `<mphantom>`, `<mprescripts>`, `<mroot>`, `<mrow>`, `<ms>`, `<mspace>`, `<msqrt>`, `<mstyle>`, `<msub>`, `<msubsup>`, `<msup>`, `<mtable>`, `<mtd>`, `<mtext>`, `<mtr>`, `<munder>`, `<munderover>`, `<semantics>`, `<microphone>`, `<animateMotion>`, `<mpath>`, `<usermedia>`

These attributes warn:

`drawable`, `<a hreftranslate>`, `<object classid>`

These attribute values warn:

`<area shape="circle">`, `<area shape="default">`, `<area shape="poly">`, `<area shape="rect">`, `<iframe allow="web-share">`, `<img sizes="auto">`, `<link rel="expect">`, `<meta http-equiv="accept-ch">`, `<meta http-equiv="content-language">`, `<meta http-equiv="default-style">`, `<meta http-equiv="refresh">`, `<meta name="application-title">`, `<meta name="color-scheme">`, `<meta name="referrer">`, `<meta name="responsive-embedded-sizing">`, `<meta name="theme-color">`, `<table rules="all">`, `<table rules="groups">`, `<table rules="none">`, `<table rules="rows">`

<!-- end generated -->

SVG animation elements (`<animate>`, `<animateTransform>`, and `<set>`) also warn when a static `begin` or `end` value depends on an event or on another animation, as in `begin="click"` or `end="spin.end"`. The native app ignores those values and runs only the time offsets.
