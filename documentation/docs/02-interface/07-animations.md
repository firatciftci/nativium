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

Because the core plays them, a running animation needs no JavaScript.

`document.startViewTransition()` animates as well. The core captures every element that has a `view-transition-name`, builds the `::view-transition` pseudo-elements over the page, and plays the default cross-fade and any animations that your CSS gives those pseudo-elements, with the same timing as in Chrome. If you start a transition on an element with `element.startViewTransition()`, the change applies without animating.

## Entering and leaving

`@starting-style` gives an element a style to come from when it first appears, and `allow-discrete` lets it finish its transition before it goes:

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

Register a property with `@property`, and everything that reads it moves with it:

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

On iOS, animations of `transform` and `opacity` run outside your app, so they stay smooth even while your code is busy. Everything else shares the main thread with your JavaScript, where a long task holds it up. [Threads](threads) shows how to avoid one.

## Reduced motion

`prefers-reduced-motion` follows the setting of the phone. Because nothing turns your animations off for you, turn off the ones that move things around:

```css
@media (prefers-reduced-motion: reduce) {
  .card {
    animation: none;
  }
}
```

To try it, run [`nativium drive prefer reduced-motion=true`](driver#prefer).
