---
title: Events
---

A tap fires the same events, in the same order, as a tap in Chrome on a phone. You can try it here, but with a mouse you won't see the touch events:

```ts src=./examples/events/events.ts

```

```html src=./examples/events/events.html

```

```css src=./examples/events/events.css

```

The app waits for your handlers before it does anything else, so `preventDefault()` works and the screen changes in the same frame as the touch. [Threads](threads) explains how.

## Taps and drags

A touch counts as a click if the finger lifts close to where it landed. If the finger moves more than 10px on iOS or 8dp on most Android devices, the touch counts as a drag instead. `pointermove` and `touchmove` then go to the element where the touch started. No `click` follows.

If the page starts to scroll, the element gets `pointercancel` and `touchcancel`, as it would in a browser.

On a phone, `:hover` and `(hover: hover)` never match, while `:active` matches as soon as the finger lands.

## Canceling

`preventDefault()` does what it does in Chrome:

- on `pointerdown`, no mouse events fire and focus stays where it is, but `click` still fires
- on `touchend`, neither the mouse events nor `click` fire
- on `click`, a link doesn't open, a checkbox doesn't change, and a form isn't submitted

To keep the keyboard open when the user taps a button beside a text field, cancel `pointerdown` on the button:

```ts
suggestion.addEventListener("pointerdown", (event) => event.preventDefault());
```

## Focus

Focus follows the browser's rules, with `focus`, `blur`, `focusin`, and `focusout`. When a text field gets focus, the keyboard opens, whether the user tapped the field or you called `focus()`. It closes when the field loses focus to something that isn't a text field.

With a hardware keyboard, Tab and Shift-Tab move through the page, and `:focus-visible` matches.

## Keys

To track what the user types on a soft keyboard, listen to `input`. As in Chrome on Android, `keydown` reports `Unidentified` rather than the key the user pressed.

The return key is the exception: it fires `keydown` with `Enter`. Cancel that event to prevent a line break or form submission.
