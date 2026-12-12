---
title: Units and safe areas
---

CSS lengths mean the same thing on a phone as they do in a mobile browser.

- `px` is a point on iOS and a dp on Android, the unit that both platforms lay out in.
- `rem` follows the text size the user picked in the system settings (16px at the default size).
- `vw`, `vh`, and the other viewport units measure the whole screen. Because an app has no toolbar to hide, `svh`, `lvh`, and `dvh` all equal `vh`.

## Text that scales

Text in `rem` follows along when people change the text size of their phone, but text in `px` doesn't:

```css
p {
  font-size: 1.0625rem; /* 17px at the default size */
}
```

Leave the root font size alone or set it as a percentage; a root size in `px` pins every `rem` in the app.

To try a size without opening the settings, run [`nativium drive prefer font-scale=2`](driver#prefer). [`nativium verify`](verifying-an-app) checks every screen at the largest size for you.

## Safe areas

An app draws from edge to edge, behind the status bar, the Dynamic Island, and the home indicator. `env()` tells you how much room each of them needs:

![A phone screen, with the content starting below the inset at the top and ending above the inset at the bottom.](./safe-areas.svg)

```css
body {
  padding: calc(env(safe-area-inset-top) + 1.5rem) 1.5rem
    calc(env(safe-area-inset-bottom) + 1.5rem);
}
```

The other two insets are `safe-area-inset-left` and `safe-area-inset-right`, which matter when the phone is on its side. The page updates when any of them changes.

A browser reports the insets only if the page asks for them. The templates do, with this tag:

```html
<!--- file: index.html --->
<meta
  name="viewport"
  content="width=device-width, initial-scale=1, viewport-fit=cover"
/>
```

## The keyboard

The keyboard covers the page without resizing it, as it does in a mobile browser. `visualViewport` shrinks by the height of the keyboard and fires `resize`:

```ts
visualViewport?.addEventListener("resize", () => {
  toolbar.style.bottom = `${innerHeight - visualViewport!.height}px`;
});
```
