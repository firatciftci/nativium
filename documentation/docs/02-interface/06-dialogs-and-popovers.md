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

People can dismiss it the way they expect: the back gesture on Android and the Escape key close it, and so does a tap on the backdrop if you set `closedby="any"`. To keep it open, cancel its `cancel` event.

A button in a `<form method="dialog">` closes the dialog with its value, `returnValue`.

## Popovers

`popover` turns any element into one that opens on top of the page, and `popovertarget` connects the button that toggles it:

```html
<button popovertarget="help">What's this?</button>
<p id="help" popover>Your booking is free until Friday.</p>
```

A tap anywhere else closes it, and so does opening another one, unless that one is `popover="manual"`.

## Native sheets and menus

These elements are drawn by your CSS. If you want the platform's own sheets, menus, and popovers instead, use [the elements of `@nativium/ui`](native-components). Any app can wrap one in a [native module](native-modules).
