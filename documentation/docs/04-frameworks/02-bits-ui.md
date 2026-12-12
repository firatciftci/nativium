---
title: Bits UI
---

With `@nativium/ui`, the dialogs, sheets, menus, and popovers of [Bits UI](https://bits-ui.com) are the platform's own on iOS and Android. Your code and the web app stay as they are.

```sh
pnpm add @nativium/ui bits-ui
```

The [Svelte integration](svelte) finds the package and swaps the imports of `bits-ui` and `vaul-svelte` in the native app, including the shadcn-svelte components in your project. If you'd rather do it yourself, pass `ui: false` to `svelte` or `sveltekit` and import from `@nativium/ui`.

| Component                               | On iOS               | On Android      |
| --------------------------------------- | -------------------- | --------------- |
| `Dialog`                                | a sheet              | a Material card |
| `AlertDialog`                           | a centered card      | a Material card |
| `Drawer` (from `vaul-svelte`)           | a sheet with detents | a bottom sheet  |
| `DropdownMenu`, `ContextMenu`, `Select` | `UIMenu`             | `PopupMenu`     |
| `Popover`, `Tooltip`, `LinkPreview`     | a popover            | a popup window  |

Everything else in Bits UI, such as `Tabs` and `Combobox`, is the original component, which renders HTML.

## Dialogs and sheets

```svelte
<script lang="ts">
  import { Drawer } from "vaul-svelte";

  let snap = $state<number | string | null>(0.5);
</script>

<Drawer.Root snapPoints={[0.5, 1]} bind:activeSnapPoint={snap}>
  <Drawer.Trigger>Filters</Drawer.Trigger>
  <Drawer.Portal>
    <Drawer.Content>
      <Drawer.Title>Filters</Drawer.Title>
      <!-- ... -->
    </Drawer.Content>
  </Drawer.Portal>
</Drawer.Root>
```

The trigger and the content are your own markup. The platform draws the container, with its corners and shadow, and the dim behind the content. The content's background color fills the container, but its own position, margins, borders, and shadow don't apply. `Overlay` and `Drawer.Handle` render nothing.

`snapPoints` become the heights where the sheet rests (Android allows three of them at most). With `modal={false}`, the page behind the sheet stays active, which suits a sheet over a map.

People close a sheet by swiping it down, tapping outside, or going back. To keep it open, cancel `onInteractOutside` or `onEscapeKeydown`:

```svelte
<Dialog.Content
  onInteractOutside={(event) => {
    if (isDirty) event.preventDefault();
  }}
>
```

## Menus

```svelte
<DropdownMenu.Root>
  <DropdownMenu.Trigger>Options</DropdownMenu.Trigger>
  <DropdownMenu.Content>
    <DropdownMenu.Item onSelect={edit}>Edit</DropdownMenu.Item>
    <DropdownMenu.CheckboxItem bind:checked={isPinned}>
      Pinned
    </DropdownMenu.CheckboxItem>
    <DropdownMenu.Separator />
    <DropdownMenu.Item data-variant="destructive" onSelect={remove}>
      Delete
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
```

The platform draws the whole menu, so only some of your markup reaches it: the text of each item, an `<svg>` at its start, a shortcut, check marks, headings, separators, and submenus. The platform also decides where the menu goes and ignores `side` and `align`.

A long press opens a `ContextMenu`, and a `Select` with a `name` submits its value along with the form around it.

## Popovers and tooltips

A popover holds your own markup and stays up to 32px narrower than the screen. `side` and `sideOffset` place it on both platforms. `align` works only on Android. iOS adds its arrow.

Because a phone has no hover, a `Tooltip` and a `LinkPreview` open with a long press. A short tap still clicks the trigger.
