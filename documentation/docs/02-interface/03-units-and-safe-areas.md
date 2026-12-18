---
title: Units and safe areas
---

CSS lengths mean the same thing on a phone as they do in a mobile browser.

- `px` corresponds to each platform’s layout unit: a point on iOS and a dp on Android.
- `rem` follows the text size the user picked in the system settings (16px at the default size).
- `vw`, `vh`, and the other viewport units measure the app's viewport. It fills the screen unless the keyboard or safe areas reduce the available space (see below). Because an app has no toolbar to hide, `svh`, `lvh`, and `dvh` all equal `vh`.

## Text that scales

When users change the text size in their phone's settings, text in `rem` scales with it, but text in `px` stays the same size:

```css
p {
  font-size: 1.0625rem; /* 17px at the default size */
}
```

Leave the root font size alone or set it as a percentage. Setting it in `px` prevents every `rem` in the app from scaling with the system text size.

To try a different text size without opening the system settings, run [`nativium drive prefer font-scale=2`](driver#prefer). [`nativium verify`](verifying-an-app) checks every screen at the largest text size.

## Safe areas

An app draws from edge to edge, behind the status bar, the Dynamic Island, and the home indicator. `env()` tells you how much room each of them needs:

![A phone screen, with the content starting below the inset at the top and ending above the inset at the bottom.](./safe-areas.svg)

```css
body {
  padding: calc(env(safe-area-inset-top) + 1.5rem) 1.5rem
    calc(env(safe-area-inset-bottom) + 1.5rem);
}
```

The other two insets, `safe-area-inset-left` and `safe-area-inset-right`, matter when the phone is on its side. The page updates whenever any inset changes.

As in a browser, the page must request the insets with `viewport-fit=cover`. Without it, the app keeps the page inside the safe area, fills the margins with the page's background, and reports every inset as `0`.

The templates request the insets with this tag:

```html
<!--- file: index.html --->
<meta
  name="viewport"
  content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
/>
```

## The keyboard

As in Chrome on Android and Safari on iOS, the `interactive-widget` key in the viewport meta tag controls what resizes when the keyboard opens:

- `resizes-content`, which the templates use, shrinks the viewport to the space above the keyboard. `innerHeight` and the viewport units shrink with it, so a toolbar fixed to the bottom of the viewport sits just above the keyboard.
- `resizes-visual`, the default, keeps the layout as it is and lets the keyboard cover the page. Only `visualViewport` shrinks by the height of the keyboard and fires `resize`:

```ts
visualViewport?.addEventListener("resize", () => {
  toolbar.style.bottom = `${innerHeight - visualViewport!.height}px`;
});
```

- `overlays-content` resizes nothing. `navigator.virtualKeyboard` fires `geometrychange` with the keyboard's rectangle in `boundingRect`. In CSS, you can get the same rectangle from `env(keyboard-inset-top)`, `env(keyboard-inset-height)`, and the other `keyboard-inset-*` variables. Setting `navigator.virtualKeyboard.overlaysContent` to `true` has the same effect regardless of the key's value.
