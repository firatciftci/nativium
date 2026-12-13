<script lang="ts">
  import {
    AlertDialog,
    ContextMenu,
    Dialog,
    DropdownMenu,
    Popover,
    Tooltip,
  } from "@nativium/ui/internal/bits";
  import { Drawer } from "@nativium/ui/internal/vaul";

  let dialog = $state(false);
  let alert = $state(false);
  let drawer = $state(false);
  let snap = $state<number | string | null>(0.5);
  let popover = $state(false);
  let tooltip = $state(false);
  let menu = $state(false);
  let bold = $state(false);
  let size = $state("medium");
  let log = $state<Array<string>>([]);

  function note(entry: string): void {
    log = [...log, entry];
  }
</script>

<main class="main">
  <button class="before">Before</button>

  <Dialog.Root bind:open={dialog}>
    <Dialog.Trigger class="dialog-trigger">Edit profile</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay class="overlay" />
      <Dialog.Content
        class="dialog"
        onInteractOutside={(event) => {
          note("outside");
          if (log.filter((entry) => entry === "outside").length === 1)
            event.preventDefault();
        }}
      >
        <Dialog.Title>Edit profile</Dialog.Title>
        <Dialog.Description>Make changes here.</Dialog.Description>
        <input class="name" value="Ada" />
        <Dialog.Close class="dialog-close">Save</Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>

  <AlertDialog.Root bind:open={alert}>
    <AlertDialog.Trigger class="alert-trigger">Delete</AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Content class="alert">
        <AlertDialog.Title>Are you sure?</AlertDialog.Title>
        <AlertDialog.Cancel class="alert-cancel">Cancel</AlertDialog.Cancel>
        <AlertDialog.Action class="alert-action" onclick={() => note("deleted")}
          >Continue</AlertDialog.Action
        >
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>

  <Drawer.Root
    bind:open={drawer}
    snapPoints={[0.5, 1]}
    bind:activeSnapPoint={snap}
  >
    <Drawer.Trigger class="drawer-trigger">Filters</Drawer.Trigger>
    <Drawer.Portal>
      <Drawer.Overlay class="drawer-overlay" />
      <Drawer.Content class="drawer">
        <Drawer.Handle />
        <Drawer.Title>Filters</Drawer.Title>
      </Drawer.Content>
    </Drawer.Portal>
  </Drawer.Root>

  <DropdownMenu.Root bind:open={menu}>
    <DropdownMenu.Trigger class="menu-trigger">Options</DropdownMenu.Trigger>
    <DropdownMenu.Content>
      <DropdownMenu.Group>
        <DropdownMenu.GroupHeading>Account</DropdownMenu.GroupHeading>
        <DropdownMenu.Item onSelect={() => note("profile")}
          ><svg class="profile-icon" viewBox="0 0 24 24" aria-hidden="true"
            ><circle cx="12" cy="12" r="10" /></svg
          >Profile
          <span data-slot="dropdown-menu-shortcut">⌘P</span></DropdownMenu.Item
        >
        <DropdownMenu.Item disabled>Billing</DropdownMenu.Item>
      </DropdownMenu.Group>
      <DropdownMenu.Separator />
      <DropdownMenu.CheckboxItem bind:checked={bold}
        ><svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6" /></svg
        >Bold</DropdownMenu.CheckboxItem
      >
      <DropdownMenu.RadioGroup bind:value={size}>
        <DropdownMenu.RadioItem value="small">Small</DropdownMenu.RadioItem>
        <DropdownMenu.RadioItem value="medium">Medium</DropdownMenu.RadioItem>
      </DropdownMenu.RadioGroup>
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger
          >Share<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg
          ></DropdownMenu.SubTrigger
        >
        <DropdownMenu.SubContent>
          <DropdownMenu.Item onSelect={() => note("email")}
            >Email</DropdownMenu.Item
          >
        </DropdownMenu.SubContent>
      </DropdownMenu.Sub>
    </DropdownMenu.Content>
  </DropdownMenu.Root>

  <ContextMenu.Root>
    <ContextMenu.Trigger class="area">Press and hold</ContextMenu.Trigger>
    <ContextMenu.Content>
      <ContextMenu.Item onSelect={() => note("copy")}>Copy</ContextMenu.Item>
    </ContextMenu.Content>
  </ContextMenu.Root>

  <Popover.Root bind:open={popover}>
    <Popover.Trigger class="popover-trigger">Details</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content class="popover" side="top">
        <p>Popover body</p>
        <Popover.Close class="popover-close">Done</Popover.Close>
        <Popover.Arrow />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>

  <Tooltip.Provider>
    <Tooltip.Root bind:open={tooltip}>
      <Tooltip.Trigger class="tooltip-trigger">Hint</Tooltip.Trigger>
      <Tooltip.Content class="tooltip">Saved automatically</Tooltip.Content>
    </Tooltip.Root>
  </Tooltip.Provider>

  <p class="log">{log.join(" ")}</p>
  <p class="state">
    {dialog}
    {alert}
    {drawer}
    {snap}
    {popover}
    {tooltip}
    {menu}
    {bold}
    {size}
  </p>
</main>
