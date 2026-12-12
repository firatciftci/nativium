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

`::-webkit-input-placeholder`, `::checkmark`, `::column`, `::cue`, `::cue()`, `::details-content`, `::first-line`, `::grammar-error`, `::highlight()`, `::interest-button`, `::picker-icon`, `::picker()`, `::scroll-button()`, `::scroll-marker`, `::scroll-marker-group`, `::search-text`, `::spelling-error`, `::target-text`, `::view-transition`, `::view-transition-group-children()`, `::view-transition-group()`, `::view-transition-image-pair()`, `::view-transition-new()`, `::view-transition-old()`, `:active-view-transition`, `:active-view-transition-type()`, `:autofill`, `:buffering`, `:current`, `:default`, `:first`, `:first-line`, `:future`, `:interest-source`, `:interest-target`, `:left`, `:muted`, `:navigation-source`, `:past`, `:paused`, `:picture-in-picture`, `:playing`, `:right`, `:seeking`, `:stalled`, `:target`, `:target-after`, `:target-before`, `:target-current`, `:visited`, `:volume-locked`, `:xr-overlay`

These at-rules warn:

`@counter-style`, `@function`, `@import`, `@page`, `@position-try`, `@scope`, `@view-transition`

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

`<camera>`, `<fencedframe>`, `<frame>`, `<frameset>`, `<install>`, `<marquee>`, `<annotation>`, `<annotation-xml>`, `<maction>`, `<math>`, `<merror>`, `<mfrac>`, `<mi>`, `<mmultiscripts>`, `<mn>`, `<mo>`, `<mover>`, `<mpadded>`, `<mphantom>`, `<mprescripts>`, `<mroot>`, `<mrow>`, `<ms>`, `<mspace>`, `<msqrt>`, `<mstyle>`, `<msub>`, `<msubsup>`, `<msup>`, `<mtable>`, `<mtd>`, `<mtext>`, `<mtr>`, `<munder>`, `<munderover>`, `<semantics>`, `<microphone>`, `<ruby>`, `<animate>`, `<animateMotion>`, `<animateTransform>`, `<mpath>`, `<set>`, `<usermedia>`

These attributes warn:

`<audio controlslist>`, `<video controlslist>`

<!-- end generated -->

### No effect on native platforms

Only part of what `<svelte:window>`, `<svelte:document>`, `<svelte:body>`, and `<svelte:head>` offer carries over, since they reach into a browser document that a native app doesn't have.

<!-- generated: warning-no-native-effect -->

```
{feature} has no effect on native platforms
```

On `<svelte:window>`, `<svelte:document>`, and `<svelte:body>`, these work, and every other attribute warns:

- event attributes such as `onresize` and `onkeydown`
- `bind:innerWidth`
- `bind:innerHeight`
- `bind:outerWidth`
- `bind:outerHeight`
- `bind:devicePixelRatio`
- `bind:scrollX`
- `bind:scrollY`
- `bind:online`
- `bind:activeElement`
- `bind:visibilityState`

Inside `<svelte:head>`, `<title>` sets `document.title`, and these elements are ignored without a warning:

`<meta>`, `<link>`

Every other element, and `{@html}`, warns.

<!-- end generated -->
