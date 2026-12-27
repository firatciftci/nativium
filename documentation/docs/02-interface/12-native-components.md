---
title: Native components
---

`@nativium/ui` provides custom elements for dialogs, sheets, menus, selects, and popovers. On iOS and Android, each element uses the platform's own control. On the web, each element wraps the closest HTML primitive, such as `<dialog>` or a popover, and takes on its behavior.

The elements don't depend on a framework, so they work the same in Svelte, Preact, React, Vue, or plain HTML.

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

Importing `@nativium/ui` on its own defines all the elements.

| Element                                             | On iOS               | On Android      | On the web                               |
| --------------------------------------------------- | -------------------- | --------------- | ---------------------------------------- |
| `<nv-dialog>`                                       | a sheet              | a Material card | a modal `<dialog>`                       |
| `<nv-alertdialog>`                                  | a centered card      | a Material card | a modal `<dialog>`                       |
| `<nv-sheet>`                                        | a sheet with detents | a bottom sheet  | a `<dialog>` at the bottom of the screen |
| `<nv-menu>`, `<nv-select>`                          | `UIMenu`             | `PopupMenu`     | a popover                                |
| `<nv-popover>`, `<nv-tooltip>`, `<nv-link-preview>` | a popover            | a popup window  | a popover                                |
| `<nv-combobox>`                                     | a popover            | a popover       | a popover                                |
| `<nv-navigation-bar>`                               | a navigation bar     | a top app bar   | a `<header>`                             |

Style each element with your own classes. They override the baseline styles because the baseline selectors have no specificity. If you omit the baseline, the elements keep their behavior but draw nothing of their own.

The platform draws the container, including its corners and shadow, and dims the area behind it. The element's background color fills the container, but its position, margins, borders, and shadow don't apply.

## Attributes, state, and parts

Each attribute is an element's property in lowercase, as in HTML: `keepOpen` is `keepopen`, and `htmlFor` is `for`. A boolean attribute is on when it's present, and none is on by default.

An element's state is in its attributes, such as `open`, `checked`, and `disabled`. Where no attribute says it, `data-state` does: `active` on the combobox option that the arrow keys reached, and `dragging` on a sheet that someone drags by its handle on the web.

Tailwind's `open:` variant matches an open element. `checked:` and `disabled:` match only form controls, such as `nv-select` and the input in a combobox. For a menu item, use `aria-checked:` and `aria-disabled:`.

These are the parts that `::part()` can style:

| Element                             | Parts                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `<nv-dialog>`, `<nv-alertdialog>`   | `dialog`                                                               |
| `<nv-sheet>`                        | `dialog`, `handle`                                                     |
| `<nv-menu>`                         | `menu`                                                                 |
| `<nv-select>`, `<nv-combobox>`      | `listbox`                                                              |
| `<nv-popover>`, `<nv-link-preview>` | `popover`                                                              |
| `<nv-tooltip>`                      | `tooltip`                                                              |
| `<nv-navigation-bar>`               | `bar`, `back`, `leading`, `title`, `heading`, `subheading`, `trailing` |

For example, `nv-sheet::part(handle)` is a sheet's handle. To style the dimmed area behind a dialog or sheet, target its `::backdrop` with `nv-dialog::part(dialog)::backdrop` or `nv-sheet::part(dialog)::backdrop`.

## Dialogs and sheets

`<nv-dialog>`, `<nv-alertdialog>`, and `<nv-sheet>` work like `<dialog>`. They have the `open` property, `show()`, `close()`, `requestClose()`, `closedby`, and `returnValue`, and they fire `beforetoggle`, `toggle`, `cancel`, and `close`.

Submitting a `<form method="dialog">` inside a dialog or sheet closes it with the value of the button that submitted the form. To open or close a dialog or sheet from a button, use `commandfor` with the `--show`, `--close`, `--request-close`, or `--toggle` command.

```html
<button commandfor="delete" command="--show">Delete account</button>
<nv-alertdialog id="delete" aria-labelledby="delete-title">
  <form method="dialog">
    <h2 id="delete-title">Delete your account?</h2>
    <button value="cancel">Cancel</button>
    <button value="delete">Delete</button>
  </form>
</nv-alertdialog>
```

People can close a dialog or sheet by swiping down, tapping outside, or going back. Each action fires `cancel` first. Canceling the event keeps the dialog or sheet open. An alert dialog ignores taps outside it, so people close it with its own buttons or by going back. To change that, set `closedby`.

Use `snappoints` to set the heights where a sheet can rest, in pixels or as fractions of the screen. Android allows at most three snap points. The sheet fires `snap` when the current snap point, `snappoint`, changes. `backdropfrom`, which works on iOS and Android, names the snap point from which the area behind the sheet is dimmed. By default, that's the last one.

With `nonmodal`, the page behind the sheet stays active, which suits a sheet over a map.

```html
<nv-sheet snappoints="148px 0.5 1" nonmodal>…</nv-sheet>
```

## Menus and selects

`<nv-menu for="options">` opens when someone taps the element whose id is `options`. With `context`, it opens on a long press or right-click instead.

A menu can contain `<nv-menuitem>`, `<nv-menuitemcheckbox>`, `<nv-menuitemradio>`, and `<nv-submenu>`. Separate groups with `<hr>`. For a group with a heading, use `<fieldset>` with a `<legend>`.

```html
<button id="options">Options</button>
<nv-menu for="options">
  <nv-menuitem>Edit <kbd>⌘E</kbd></nv-menuitem>
  <nv-menuitemcheckbox checked keepopen>Pinned</nv-menuitemcheckbox>
  <hr />
  <nv-menuitem destructive>Delete</nv-menuitem>
</nv-menu>
```

Choosing a menu item fires `click` on it. A checkbox or radio item changes before the event, as an `<input>` does, so the handler reads its new `checked`. Canceling the event changes the item back and keeps the menu open. Otherwise, an item that changed fires `change`, and the menu closes unless the item has `keepopen`.

A menu item can't contain a link. To open a page, navigate in the item's `click` handler.

The platform draws the whole menu, so it displays only the text of each item, an `<svg>` at the start of an item, a `<kbd>` shortcut, check marks, headings, separators, and submenus.

`<nv-select>` is a form control that displays a menu of `<option>` elements. You can group them with `<optgroup>`. The control supports `name`, `value`, and `required`. With `multiple`, it also exposes `values`. It submits its value with the enclosing form and fires `input` and `change`. Render the button's label from `value`.

## Popovers and comboboxes

`<nv-popover for="storage">` holds your own markup and opens when someone taps its anchor. Use `placement`, `distance`, and `skidding` to position it. `left` and `right` are the same sides in a right-to-left page.

Phones don't have hover, so `<nv-tooltip>` and `<nv-link-preview>` open on a long press. A short tap still clicks the anchor.

`<nv-combobox for="country">` lists `<option>` elements under an `<input>`. The input keeps focus while people choose an option. Filter the options yourself on the input's `input` event.

## Navigation bars

`<nv-navigation-bar>` shows the platform's navigation bar at the top of the screen: a `UINavigationController` bar on iOS and a Material top app bar on Android. Use `heading` to set the title and `subheading` to set the line under it. On the web, the element renders a `<header>` that you style yourself.

```html
<nv-navigation-bar heading="Inbox" subheading="3 unread">
  <nv-bar-item slot="leading" symbol="pencil">Edit</nv-bar-item>
  <nv-bar-item symbol="square.and.pencil">Compose</nv-bar-item>
</nv-navigation-bar>
```

Each `<nv-bar-item>` is a button that fires `click` when tapped. Items appear after the title by default. Use `slot="leading"` to place an item before the title. Set `disabled` to disable an item.

Give every item both text and a `symbol` (the name of an SF Symbol). iOS draws the symbol and puts the text in the overflow menu when the bar runs out of room. On a folded iPhone Duo, iOS omits items without a symbol from the vertical bar. Android shows the text.

Use `priority="high"` to keep an item in the bar or `priority="low"` to move it to the overflow menu first.

When the page's history can go back, the bar shows a back button. Tapping it fires a cancelable `back` event on the bar, then calls `history.back()`. Add `backhidden` to hide the button.

On Android, set `viewport-fit=cover` in the page's viewport meta tag so the safe area inset includes the bar.

The bar takes up space on the page, so `env(safe-area-inset-top)` includes its height. On a folded iPhone Duo, `env(safe-area-inset-right)` includes the width of the vertical bar. Use these insets to pad your content as you do for the status bar.

## Frameworks

Svelte, Preact, and React set the elements' properties and listen for their events without a wrapper. Because Svelte can't `bind:` to a custom element, pass the value and listen for the event:

```svelte
<nv-dialog open={isOpen} ontoggle={(event) => (isOpen = event.newState === "open")}>
```

For types, add `import type {} from "@nativium/ui/svelte"` or `"@nativium/ui/preact"` to a file that the compiler checks.

On a server-rendered page, a menu, select, combobox, popover, or link preview adds its ARIA attributes, such as `aria-haspopup` on your button, once the page has loaded or someone uses it. Put `aria-haspopup="menu"` in your own markup to give screen readers the right word before the script runs.

In Vue, set `compilerOptions.isCustomElement` to treat tags that start with `nv-` as custom elements.
