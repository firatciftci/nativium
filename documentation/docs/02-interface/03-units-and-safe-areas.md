---
title: Units and safe areas
---

CSS lengths mean the same thing on a phone as they do in a mobile browser.

- `px` is a point on iOS and a dp on Android, the unit that both platforms lay out in.
- `rem` follows the text size the user picked in the system settings (16px at the default size).
- `vw`, `vh`, and the other viewport units measure the app's viewport, which is the whole screen unless the keyboard or the safe areas take some of it (see below). Because an app has no toolbar to hide, `svh`, `lvh`, and `dvh` all equal `vh`.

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

Like a browser, the app reports the insets only if the page asks for them. Without `viewport-fit=cover`, the app keeps the page inside the safe area, fills the margins with the page's background, and reports every inset as `0`. The templates ask for the insets with this tag:

```html
<!--- file: index.html --->
<meta
  name="viewport"
  content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
/>
```

## The keyboard

The `interactive-widget` key of the same tag decides what the keyboard resizes, as it does in Chrome on Android and Safari on iOS:

- `resizes-content`, which the templates use, shrinks the viewport to the space above the keyboard. `innerHeight` and the viewport units shrink with it, so a toolbar fixed to the bottom of the screen sits on top of the keyboard.
- `resizes-visual`, the default, keeps the layout as it is and lets the keyboard cover the page. Only `visualViewport` shrinks by the height of the keyboard and fires `resize`:

```ts
visualViewport?.addEventListener("resize", () => {
  toolbar.style.bottom = `${innerHeight - visualViewport!.height}px`;
});
```

- `overlays-content` resizes nothing. `navigator.virtualKeyboard` fires `geometrychange` with the keyboard's rectangle in `boundingRect`, and CSS gets the same rectangle from `env(keyboard-inset-top)`, `env(keyboard-inset-height)`, and the other `keyboard-inset-*` variables. Setting `navigator.virtualKeyboard.overlaysContent` to `true` does the same with any value of the key.
