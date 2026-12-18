---
title: Native components
---

`@nativium/ui` is a set of custom elements for the controls a phone draws itself: dialogs, sheets, menus, selects, and popovers. On iOS and Android, each one is the platform's own control. On the web, each one wraps the closest HTML primitive, such as `<dialog>` or a popover and takes on that primitive's behavior. Because the elements don't depend on a framework, they work the same in Svelte, Preact, React, Vue, or plain HTML.

```sh
pnpm add @nativium/ui
```

Import the elements you use, along with the stylesheet that hides them until they're defined. If you want the plain look on the web (a border, the page's colors, and some padding), import the baseline stylesheet too.

```ts
import "@nativium/ui/dialog";
import "@nativium/ui/menu";
import "@nativium/ui/elements.css";
import "@nativium/ui/baseline.css";
```

`@nativium/ui` on its own defines all of them.

| Element                                             | On iOS               | On Android      | On the web                               |
| --------------------------------------------------- | -------------------- | --------------- | ---------------------------------------- |
| `<nv-dialog>`                                       | a sheet              | a Material card | a modal `<dialog>`                       |
| `<nv-alert-dialog>`                                 | a centered card      | a Material card | a modal `<dialog>`                       |
| `<nv-sheet>`                                        | a sheet with detents | a bottom sheet  | a `<dialog>` at the bottom of the screen |
| `<nv-menu>`, `<nv-select>`                          | `UIMenu`             | `PopupMenu`     | a popover                                |
| `<nv-popover>`, `<nv-tooltip>`, `<nv-link-preview>` | a popover            | a popup window  | a popover                                |
| `<nv-combobox>`                                     | a popover            | a popover       | a popover                                |
| `<nv-navigation-bar>`                               | a navigation bar     | a top app bar   | a `<header>`                             |

You style each element with your own classes; they win over the baseline because its selectors have no specificity. If you leave the baseline out, the elements keep their behavior and draw nothing of their own. The platform draws the container, with its corners and shadow, and the dim behind it. The element's background color fills the container, but its own position, margins, borders, and shadow don't apply. You style the pieces inside an element, such as the sheet's handle, with `::part()` (for example, `nv-sheet::part(handle)`). The dim behind a dialog or a sheet is its `::backdrop`, so you style it with `nv-dialog::part(dialog)::backdrop` or `nv-sheet::part(dialog)::backdrop`.

## Dialogs and sheets

`<nv-dialog>`, `<nv-alert-dialog>`, and `<nv-sheet>` work like `<dialog>`. They have the `open` property, `show()`, `close()`, `requestClose()`, `closedby`, and `returnValue`, and they fire `beforetoggle`, `toggle`, `cancel`, and `close`. A `<form method="dialog">` inside closes them with the value of the button that submitted it. A button opens or closes one with `commandfor` and the `--show`, `--close`, `--request-close`, or `--toggle` command.

```html
<button commandfor="delete" command="--show">Delete account</button>
<nv-alert-dialog id="delete" aria-labelledby="delete-title">
  <form method="dialog">
    <h2 id="delete-title">Delete your account?</h2>
    <button value="cancel">Cancel</button>
    <button value="delete">Delete</button>
  </form>
</nv-alert-dialog>
```

People close a dialog or a sheet by swiping it down, tapping outside, or going back. Each of these fires `cancel` first; canceling it keeps the dialog open. An alert dialog closes only from its own buttons, unless you set `closedby`.

`snap-points` on a sheet are the heights where it rests, in pixels or as fractions of the screen (Android allows three at most). The sheet fires `snap` when `snap-point`, the current one, changes. With `modal="false"`, the page behind the sheet stays active, which suits a sheet over a map.

```html
<nv-sheet snap-points="148px 0.5 1" modal="false">…</nv-sheet>
```

## Menus and selects

`<nv-menu for="options">` opens from a tap on the element whose id is `options`. With `context`, it opens from a long press or a right click instead. A menu holds `<nv-menuitem>`, `<nv-menuitemcheckbox>`, `<nv-menuitemradio>`, and `<nv-submenu>`, with `<hr>` between groups and `<fieldset>` with a `<legend>` for a group with a heading.

```html
<button id="options">Options</button>
<nv-menu for="options">
  <nv-menuitem>Edit <kbd>⌘E</kbd></nv-menuitem>
  <nv-menuitemcheckbox checked keepopen>Pinned</nv-menuitemcheckbox>
  <hr />
  <nv-menuitem variant="destructive">Delete</nv-menuitem>
</nv-menu>
```

Choosing an item fires `click` and then `select` on it. After that, a checkbox item toggles and a radio item checks, each firing `change`, and the menu closes unless the item has `keepopen`. Canceling `select` skips this and keeps the menu open. The platform draws the whole menu, so only some of your markup reaches it: the text of each item, an `<svg>` at its start, a `<kbd>` shortcut, check marks, headings, separators, and submenus.

`<nv-select>` is a menu of `<option>` elements, in `<optgroup>` groups if you like, that works as a form control. It has `name`, `value`, `values` with `multiple`, and `required`. It submits its value with the form around it and fires `input` and `change`. You render the button's label from `value`.

## Popovers and comboboxes

`<nv-popover for="storage">` holds your own markup and opens from a tap on its anchor. `placement`, `distance`, and `skidding` place it. Because a phone has no hover, `<nv-tooltip>` and `<nv-link-preview>` open with a long press there. A short tap still clicks the anchor.

`<nv-combobox for="country">` lists `<option>` elements under an `<input>`, and the input keeps the focus while people pick one. Filter the options yourself on the input's `input` event.

## Navigation bars

`<nv-navigation-bar>` shows the platform's navigation bar at the top of the screen: a `UINavigationController` bar on iOS and a Material top app bar on Android. Use `heading` to set the title and `subheading` to set the line under it. On the web, the element renders a `<header>` that you style yourself.

```html
<nv-navigation-bar heading="Inbox" subheading="3 unread">
  <nv-bar-item slot="leading" symbol="pencil">Edit</nv-bar-item>
  <nv-bar-item symbol="square.and.pencil">Compose</nv-bar-item>
</nv-navigation-bar>
```

Each `<nv-bar-item>` is a button in the bar that fires `click` when tapped. Items go after the title unless they have `slot="leading"`. Give every item both text and a `symbol` (the name of an SF Symbol). iOS draws the symbol and puts the text in the overflow menu when the bar runs out of room. On a folded iPhone Duo, iOS leaves an item without a symbol out of the vertical bar. Android shows the text. `priority="high"` keeps an item in the bar; `priority="low"` moves it to the overflow menu first. `disabled` turns an item off.

When the page's history can go back, the bar shows a back button. A tap on it fires a cancelable `back` event on the bar, then calls `history.back()`. Add `back-hidden` to leave the button out.

The bar takes room from the page, so `env(safe-area-inset-top)` includes its height, and on a folded iPhone Duo, `env(safe-area-inset-right)` includes the width of the vertical bar. Pad your content with them, as you already do for the status bar. On Android, the page needs `viewport-fit=cover` in its viewport meta tag for the inset to include the bar.

## Frameworks

Svelte, Preact, and React set the elements' properties and listen for their events without a wrapper. Because Svelte can't `bind:` to a custom element, pass the value and listen for the event:

```svelte
<nv-dialog open={isOpen} ontoggle={(event) => (isOpen = event.newState === "open")}>
```

For types, add `import type {} from "@nativium/ui/svelte"` or `"@nativium/ui/preact"` to a file that the compiler checks. Vue needs `compilerOptions.isCustomElement` to treat tags that start with `nv-` as custom elements.
