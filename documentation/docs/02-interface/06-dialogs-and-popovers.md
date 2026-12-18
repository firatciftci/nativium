---
title: Dialogs and popovers
---

Since `<dialog>` and the `popover` attribute work as they do in Chrome, this dialog needs no script to open or close:

```html src=./examples/confirm/confirm.html

```

```css src=./examples/confirm/confirm.css

```

```ts src=./examples/confirm/confirm.ts

```

## Dialogs

A modal dialog sits above the page, with a `::backdrop` you can style. Until it closes, the rest of the page is inert: taps don't reach it, and neither does a screen reader. Focus moves into the dialog when it opens and goes back when it closes.

The back gesture on Android and the Escape key close the dialog. If you set `closedby="any"`, tapping the backdrop also closes it. To keep the dialog open, cancel its `cancel` event.

A button in a `<form method="dialog">` closes the dialog and sets the dialog's `returnValue` to the button's value.

## Popovers

Use `popover` to make any element open on top of the page. Set `popovertarget` on the button that toggles the popover:

```html
<button popovertarget="help">What's this?</button>
<p id="help" popover>Your booking is free until Friday.</p>
```

Tapping outside the popover closes it. Opening another popover also closes it unless the new popover has `popover="manual"`.

## Native sheets and menus

Your CSS controls how dialogs and popovers look. For the platform's own sheets, menus, and popovers, use [the elements of `@nativium/ui`](native-components). Any app can wrap one of these elements in a [native module](native-modules).
