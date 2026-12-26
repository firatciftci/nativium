---
title: Compiler warnings
---

The Vite plugin warns you at build time when a component uses a feature that works on the web but not on iOS and Android. Warnings never stop the build. The web build keeps the behavior the plugin warns about.

### Unsupported CSS

The plugin checks every declaration in a component's `<style>` block and the static text of its `style` attributes against the [supported properties](css-properties). It also checks selectors, at-rules, media features, and container features against the [supported selectors](css-selectors) and [at-rules and queries](css-at-rules). The same checks run on the compiled CSS from your `.css` files, including Tailwind's output.

The plugin doesn't warn about custom properties or declarations that use `var()` because their values aren't known until the cascade runs. It also skips properties that Chromium doesn't ship because the web build ignores them.

<!-- generated: warning-unsupported-css -->

```
{feature} is not supported on iOS and Android yet, so the native app ignores it, while the web build still applies it.
```

These selectors warn:

`::checkmark`, `::details-content`, `::grammar-error`, `::interest-button`, `::picker-icon`, `::picker()`, `::search-text`, `::spelling-error`, `::target-text`, `:buffering`, `:current`, `:future`, `:interest-source`, `:interest-target`, `:muted`, `:navigation-source`, `:past`, `:paused`, `:picture-in-picture`, `:playing`, `:seeking`, `:stalled`, `:visited`, `:volume-locked`, `:xr-overlay`

These at-rules warn:

`@counter-style`, `@function`

These container features warn:

`(scrollable)`, `(scrolled)`, `(snapped)`, `(stuck)`

Declarations inside these at-rules never warn:

`@font-face`, `@font-feature-values`, `@font-palette-values`, `@property`, `@counter-style`, `@page`

<!-- end generated -->

`@custom-media` warns too, because browsers don't support it either. Only the four [platform queries](styling#platform-styles) work, and the plugin defines them.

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

`<area shape="circle">`, `<area shape="default">`, `<area shape="poly">`, `<area shape="rect">`, `<iframe allow="web-share">`, `<img sizes="auto">`, `<link rel="expect">`, `<meta http-equiv="accept-ch">`, `<meta http-equiv="content-language">`, `<meta http-equiv="default-style">`, `<meta http-equiv="refresh">`, `<meta name="application-title">`, `<meta name="referrer">`, `<meta name="responsive-embedded-sizing">`, `<table rules="all">`, `<table rules="groups">`, `<table rules="none">`, `<table rules="rows">`

<!-- end generated -->

For SVG animation elements (`<animate>`, `<animateTransform>`, and `<set>`), the plugin also warns when a static `begin` or `end` value depends on an event or another animation, as in `begin="click"` or `end="spin.end"`. The native app ignores those values and uses only time offsets.

### Ignored viewport settings

The plugin warns when the viewport meta tag in `index.html` sets a `width` other than `device-width` or an `initial-scale` other than `1`:

```
The native app ignores {settings} in index.html's viewport meta tag and lays the page out at the width of its view, while a browser follows the tag. Set width=device-width and initial-scale=1 to get the same layout in both.
```
