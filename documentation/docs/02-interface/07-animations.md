---
title: Animations
---

Transitions, keyframes, scroll-driven animations, and `element.animate()` all run on a phone, with the same timing and the same events as in Chrome. This example measures fifteen tiles before and after it shuffles them, then animates each one to its new place:

```ts src=./examples/shuffle/shuffle.ts

```

```html src=./examples/shuffle/shuffle.html

```

```css src=./examples/shuffle/shuffle.css

```

The core plays animations, so they don't need JavaScript once they're running.

`document.startViewTransition()` animates changes to the page. The core captures every element that has a `view-transition-name` and builds the `::view-transition` pseudo-elements over the page. It plays the default cross-fade and any animations you define in CSS for those pseudo-elements, with the same timing as in Chrome.

If you call `element.startViewTransition()`, the change takes effect without an animation.

## Entering and leaving

`@starting-style` sets the initial style for an element's transition when it first appears. `allow-discrete` lets the element finish its transition before it disappears:

```css
.toast {
  transition:
    opacity 200ms,
    translate 200ms,
    display 200ms allow-discrete;

  @starting-style {
    opacity: 0;
    translate: 0 1rem;
  }

  &[hidden] {
    display: none;
    opacity: 0;
  }
}
```

## Following the scroll

`animation-timeline` ties an animation to a scroll position instead of a clock. `view()` follows the element as it crosses the screen:

```css
.card {
  animation: appear linear both;
  animation-timeline: view();
  animation-range: entry;
}

@keyframes appear {
  from {
    opacity: 0;
    translate: 0 2.5rem;
  }
}
```

## Animating a custom property

Register a custom property with `@property`. When you animate it, every property that uses its value animates with it:

```css
@property --progress {
  syntax: "<number>";
  inherits: true;
  initial-value: 0;
}

.ring {
  background: conic-gradient(
    currentColor calc(var(--progress) * 1turn),
    transparent 0
  );
  transition: --progress 400ms;
}
```

## Keeping it smooth

On iOS, `transform` and `opacity` animations usually run outside your app, so they can keep running even while your code is busy.

A long task on the JavaScript thread delays animations that run on that thread. See [Threads](threads) for how to avoid long tasks.

## Reduced motion

`prefers-reduced-motion` reflects the phone's setting, but it doesn't turn off animations automatically. When the user prefers reduced motion, turn off animations that move elements around:

```css
@media (prefers-reduced-motion: reduce) {
  .card {
    animation: none;
  }
}
```

To try it, run [`nativium drive prefer reduced-motion=true`](driver#prefer).
