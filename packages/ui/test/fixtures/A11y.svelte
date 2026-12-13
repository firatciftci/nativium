<script lang="ts">
  import {
    AlertDialog,
    Dialog,
    Drawer,
    LinkPreview,
    Popover,
    Tooltip,
  } from "@nativium/ui";

  let tooltip = $state(false);
  let preview = $state(false);
</script>

<main class="main">
  <button class="before">Before</button>

  <Dialog.Root>
    <Dialog.Trigger class="dialog-trigger">Edit profile</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Content class="dialog">
        <Dialog.Title>Edit profile</Dialog.Title>
        <Dialog.Description>Make changes here.</Dialog.Description>
        <Dialog.Close>Save</Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>

  <AlertDialog.Root>
    <AlertDialog.Trigger class="alert-trigger">Delete</AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Content class="alert">
        <AlertDialog.Title>Are you sure?</AlertDialog.Title>
        <AlertDialog.Description>This cannot be undone.</AlertDialog.Description
        >
        <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
        <AlertDialog.Action>Continue</AlertDialog.Action>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>

  <Drawer.Root>
    <Drawer.Trigger class="drawer-trigger">Filters</Drawer.Trigger>
    <Drawer.Portal>
      <Drawer.Overlay />
      <Drawer.Content class="drawer">
        <Drawer.Handle />
        <Drawer.Title>Filters</Drawer.Title>
        <Drawer.Description>Narrow the results.</Drawer.Description>
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>

  <Popover.Root>
    <Popover.Trigger class="popover-trigger">Details</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content class="popover">
        <h2>Popover title</h2>
        <p>Popover body</p>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>

  <Tooltip.Provider>
    <Tooltip.Root bind:open={tooltip}>
      <Tooltip.Trigger class="tooltip-trigger">Hint</Tooltip.Trigger>
      <Tooltip.Content class="tooltip">Saved automatically</Tooltip.Content>
    </Tooltip.Root>
  </Tooltip.Provider>

  <LinkPreview.Root bind:open={preview}>
    <LinkPreview.Trigger class="preview-trigger" href="/ada"
      >Ada</LinkPreview.Trigger
    >
    <LinkPreview.Content class="preview">
      <p>Ada Lovelace</p>
    </LinkPreview.Content>
  </LinkPreview.Root>

  <button class="show-tooltip" onclick={() => (tooltip = true)}
    >Show tooltip</button
  >
  <button class="show-preview" onclick={() => (preview = true)}
    >Show preview</button
  >
</main>
