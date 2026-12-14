<script lang="ts">
  import "@nativium/ui/alert-dialog";
  import "@nativium/ui/combobox";
  import "@nativium/ui/dialog";
  import "@nativium/ui/link-preview";
  import "@nativium/ui/menu";
  import "@nativium/ui/select";
  import "@nativium/ui/popover";
  import "@nativium/ui/sheet";
  import "@nativium/ui/tooltip";
  import Button from "#lib/components/ui/button.svelte";
  import NotesCard from "#lib/NotesCard.svelte";
  import Busy from "./Busy.svelte";
  import Editing from "./Editing.svelte";
  import Frames from "./Frames.svelte";
  import Graphics from "./Graphics.svelte";
  import Media from "./Media.svelte";
  import Peers from "./Peers.svelte";
  import Workers from "./Workers.svelte";

  let name = $state("Ada Lovelace");
  let draft = $state("Ada Lovelace");
  let dialog = $state(false);
  let snap = $state("148px");
  let bold = $state(false);
  let size = $state("medium");
  let last = $state("Nothing yet");
  let city = $state("");
  let expanded = $state(false);
  let country = $state("");
  let query = $state("");
  const cities = ["Amsterdam", "Athens", "Berlin", "Lisbon", "Madrid", "Paris"];
  const actions = { "aria-actions": "lab-reply lab-archive" };
  const countries = [
    "Argentina",
    "Australia",
    "Austria",
    "Belgium",
    "Brazil",
    "Canada",
    "Chile",
  ];
  const matches = $derived(
    countries.filter((name) =>
      name.toLowerCase().includes(query.toLowerCase()),
    ),
  );
</script>

{#snippet icon(paths: Array<string>)}
  <svg
    class="size-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {#each paths as path (path)}<path d={path} />{/each}
  </svg>
{/snippet}

<main
  class="mx-auto flex max-w-lg flex-col gap-6 px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)]"
>
  <header class="flex flex-col gap-1">
    <h1 class="text-2xl font-semibold">Lab</h1>
    <p class="status text-sm text-muted-foreground">Last action: {last}</p>
  </header>

  <Editing />

  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Dialogs</h2>
    <p class="text-sm text-muted-foreground">Name: {name}</p>
    <div class="flex flex-wrap gap-2">
      <Button
        variant="outline"
        class="dialog-trigger"
        commandfor="edit-profile"
        command="--show">Edit profile</Button
      >
      <nv-dialog
        id="edit-profile"
        class="w-full max-w-[calc(100%-2rem)] rounded-lg border border-border bg-background p-6 text-foreground shadow-lg sm:max-w-lg"
        aria-labelledby="edit-profile-title"
        aria-describedby="edit-profile-description"
        open={dialog}
        onbeforetoggle={(event) => {
          if (event.newState === "open") draft = name;
        }}
        ontoggle={(event) => {
          dialog = event.newState === "open";
        }}
      >
        <div class="grid gap-4">
          <div class="flex flex-col gap-2 text-center sm:text-left">
            <h2
              id="edit-profile-title"
              class="text-lg leading-none font-semibold"
            >
              Edit profile
            </h2>
            <p
              id="edit-profile-description"
              class="text-sm text-muted-foreground"
            >
              Change your name, then save.
            </p>
          </div>
          <label class="flex flex-col gap-2 text-sm font-medium">
            Name
            <input
              class="name h-10 w-full min-w-0 rounded-md border border-border bg-background px-3 text-base"
              bind:value={draft}
            />
          </label>
          <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              class="save"
              onclick={() => {
                name = draft;
                last = "Saved profile";
                dialog = false;
              }}>Save</Button
            >
          </div>
        </div>
      </nv-dialog>

      <Button
        variant="destructive"
        class="alert-trigger"
        commandfor="delete-account"
        command="--show">Delete account</Button
      >
      <nv-alert-dialog
        id="delete-account"
        class="w-full max-w-[calc(100%-2rem)] rounded-lg border border-border bg-background p-6 text-foreground shadow-lg sm:max-w-lg"
        aria-labelledby="delete-account-title"
        aria-describedby="delete-account-description"
        onclose={(event) => {
          if (event.currentTarget.returnValue === "delete")
            last = "Deleted account";
        }}
      >
        <form method="dialog" class="grid gap-4">
          <div class="flex flex-col gap-2 text-center sm:text-left">
            <h2
              id="delete-account-title"
              class="text-lg leading-none font-semibold"
            >
              Delete your account?
            </h2>
            <p
              id="delete-account-description"
              class="text-sm text-muted-foreground"
            >
              This removes your profile and all of its data.
            </p>
          </div>
          <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" class="cancel" value="cancel"
              >Cancel</Button
            >
            <Button variant="destructive" class="confirm" value="delete"
              >Delete</Button
            >
          </div>
        </form>
      </nv-alert-dialog>
    </div>
  </section>

  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Sheet</h2>
    <Button
      variant="outline"
      class="drawer-trigger self-start"
      commandfor="filters"
      command="--show">Filters</Button
    >
    <nv-sheet
      id="filters"
      class="w-full rounded-t-[10px] border border-border bg-background p-4 text-foreground"
      aria-labelledby="filters-title"
    >
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-1.5 pb-2">
          <h2 id="filters-title" class="font-semibold">Filters</h2>
          <p class="text-sm text-muted-foreground">Pick what the feed shows.</p>
        </div>
        <label class="flex items-center gap-3 text-sm">
          <input type="checkbox" class="size-4" checked />
          Photos
        </label>
        <label class="flex items-center gap-3 text-sm">
          <input type="checkbox" class="size-4" />
          Videos
        </label>
        <div
          id="saved-filter"
          class="saved rounded-md border border-dashed border-border px-3 py-2 text-sm"
        >
          Saved filter: Weekend
        </div>
        <nv-menu
          for="saved-filter"
          context
          class="w-48 rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
        >
          <nv-menuitem
            onselect={() => {
              last = "Renamed saved filter";
            }}>Rename</nv-menuitem
          >
        </nv-menu>
        <Button
          class="apply"
          commandfor="filters"
          command="--close"
          onclick={() => {
            last = "Applied filters";
          }}>Apply</Button
        >
      </div>
    </nv-sheet>
    <Button
      variant="outline"
      class="snap-trigger self-start"
      commandfor="snaps"
      command="--show">Snap points</Button
    >
    <nv-sheet
      id="snaps"
      class="w-full rounded-t-[10px] border border-border bg-background p-4 text-foreground"
      aria-labelledby="snaps-title"
      snap-points="148px 355px 1"
      snap-point={snap}
      onsnap={(event) => {
        snap = event.currentTarget.snapPoint ?? snap;
      }}
    >
      <div class="flex flex-col gap-1.5 pb-2">
        <h2 id="snaps-title" class="font-semibold">Snap points</h2>
        <p class="text-sm text-muted-foreground">At: {snap}</p>
      </div>
    </nv-sheet>
    <Button
      variant="outline"
      class="player-trigger self-start"
      commandfor="player"
      command="--show">Mini player</Button
    >
    <nv-sheet
      id="player"
      class="w-full rounded-t-[10px] border border-border bg-background p-4 text-foreground"
      aria-labelledby="player-title"
      modal="false"
    >
      <div class="flex flex-col gap-1.5 pb-2">
        <h2 id="player-title" class="font-semibold">Now playing</h2>
        <p class="text-sm text-muted-foreground">
          The page behind stays usable.
        </p>
      </div>
    </nv-sheet>
  </section>

  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Menus</h2>
    <p class="text-sm text-muted-foreground">
      Bold: {bold ? "on" : "off"}, size: {size}
    </p>
    <Button variant="outline" id="options" class="menu-trigger self-start"
      >Options</Button
    >
    <nv-menu
      for="options"
      class="w-56 rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
    >
      <fieldset>
        <legend>Account</legend>
        <nv-menuitem
          onselect={() => {
            last = "Opened profile";
          }}
          >{@render icon([
            "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2",
            "M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
          ])}Profile <kbd>⌘P</kbd></nv-menuitem
        >
        <nv-menuitem disabled>Billing</nv-menuitem>
      </fieldset>
      <hr />
      <nv-menuitemcheckbox
        keepopen
        checked={bold}
        onchange={(event) => {
          bold = event.currentTarget.checked;
        }}>Bold</nv-menuitemcheckbox
      >
      <hr />
      <fieldset>
        {#each ["small", "medium", "large"] as value (value)}
          <nv-menuitemradio
            checked={size === value}
            onchange={() => {
              size = value;
            }}>{value[0]?.toUpperCase()}{value.slice(1)}</nv-menuitemradio
          >
        {/each}
      </fieldset>
      <hr />
      <nv-submenu>
        <nv-menuitem
          >{@render icon([
            "M12 2v13",
            "m16 6-4-4-4 4",
            "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8",
          ])}Share</nv-menuitem
        >
        <nv-menu
          class="w-56 rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
        >
          <nv-menuitem
            onselect={() => {
              last = "Shared by email";
            }}>Email</nv-menuitem
          >
          <nv-menuitem
            onselect={() => {
              last = "Shared by message";
            }}>Message</nv-menuitem
          >
        </nv-menu>
      </nv-submenu>
      <hr />
      <nv-menuitem
        variant="destructive"
        onselect={() => {
          last = "Signed out";
        }}
        >{@render icon([
          "m16 17 5-5-5-5",
          "M21 12H9",
          "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",
        ])}Sign out</nv-menuitem
      >
    </nv-menu>

    <div
      id="press-area"
      class="area flex h-24 items-center justify-center rounded-md border border-dashed border-border text-sm text-muted-foreground"
    >
      Press and hold here
    </div>
    <nv-menu
      for="press-area"
      context
      class="w-48 rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
    >
      <nv-menuitem
        onselect={() => {
          last = "Copied";
        }}>Copy</nv-menuitem
      >
      <nv-menuitem
        onselect={() => {
          last = "Pasted";
        }}>Paste</nv-menuitem
      >
      <hr />
      <nv-menuitem
        variant="destructive"
        onselect={() => {
          last = "Removed";
        }}>Remove</nv-menuitem
      >
    </nv-menu>
  </section>

  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Popovers</h2>
    {#if expanded}
      <p class="rounded-md bg-muted p-4 text-sm">
        Photos use 1.8 GB and documents use 0.6 GB.
      </p>
    {/if}
    <div class="flex flex-wrap gap-2">
      <Button variant="outline" id="storage-trigger" class="popover-trigger"
        >Details</Button
      >
      <nv-popover
        id="storage"
        for="storage-trigger"
        distance="4"
        class="popover w-72 rounded-md border border-border bg-popover p-4 text-foreground shadow-md"
      >
        <div class="flex flex-col gap-2">
          <p class="font-medium">Storage</p>
          <p class="text-sm text-muted-foreground">
            You are using 2.4 GB of 15 GB.
          </p>
          <Button
            variant="outline"
            class="popover-grow"
            onclick={() => (expanded = !expanded)}
            >{expanded ? "Hide breakdown" : "Show breakdown"}</Button
          >
          <Button
            variant="outline"
            class="popover-close"
            commandfor="storage"
            command="--close">Done</Button
          >
        </div>
      </nv-popover>

      <Button variant="outline" id="autosave" class="tooltip-trigger"
        >Autosave</Button
      >
      <nv-tooltip
        for="autosave"
        distance="4"
        class="rounded-md border-0 bg-primary px-3 py-1.5 text-xs text-primary-foreground"
        >Changes save automatically</nv-tooltip
      >

      <a
        href="https://svelte.dev"
        id="svelte-link"
        class="hover-trigger inline-flex h-10 items-center text-sm font-medium underline"
        >@sveltejs</a
      >
      <nv-link-preview
        for="svelte-link"
        distance="4"
        class="w-64 rounded-md border border-border bg-popover p-4 text-foreground shadow-md"
      >
        <div class="flex flex-col gap-1">
          <p class="font-medium">Svelte</p>
          <p class="text-sm text-muted-foreground">
            Web development for the rest of us.
          </p>
        </div>
      </nv-link-preview>
    </div>
  </section>
  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Reading</h2>
    <ul class="inbox list-disc ps-5 text-sm" aria-label="Inbox">
      <li>Water is H<sub>2</sub>O</li>
      <li>Energy is mc<sup>2</sup></li>
      <li>Lunch at noon</li>
    </ul>
    <svg class="chart" width="120" height="48" viewBox="0 0 120 48">
      <title>Visits</title>
      <rect x="8" y="16" width="24" height="32" fill="currentColor"
        ><title>Monday</title></rect
      >
      <rect x="48" y="4" width="24" height="44" fill="currentColor"
        ><title>Tuesday</title></rect
      >
    </svg>
    <p class="message text-sm" {...actions}>Message from Grace</p>
    <div class="flex gap-2">
      <Button
        variant="outline"
        id="lab-reply"
        onclick={() => {
          last = "Replied";
        }}>Reply</Button
      >
      <Button
        variant="outline"
        id="lab-archive"
        onclick={() => {
          last = "Archived";
        }}>Archive</Button
      >
    </div>
  </section>

  <section class="flex flex-col gap-3 rounded-lg border border-border p-4">
    <h2 class="font-medium">Pickers</h2>
    <button
      type="button"
      id="city"
      class={[
        "select-trigger flex min-h-10 w-full items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-left text-sm",
        { "text-muted-foreground": city === "" },
      ]}
      aria-label="City"
      >{city || "Pick a city"}<span
        aria-hidden="true"
        class="text-muted-foreground">⌄</span
      ></button
    >
    <nv-select
      for="city"
      value={city}
      onchange={(event) => {
        city = event.currentTarget.value;
      }}
      class="max-h-72 min-w-[8rem] overflow-y-auto rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
    >
      <optgroup label="Cities">
        {#each cities as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </optgroup>
    </nv-select>
    <input
      id="country"
      class="combobox-input h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
      placeholder="Search countries"
      oninput={(event) => (query = event.currentTarget.value)}
    />
    <nv-combobox
      for="country"
      value={country}
      onchange={(event) => {
        country = event.currentTarget.value;
        query = "";
      }}
      class="max-h-60 overflow-y-auto rounded-md border border-border bg-popover p-1 text-foreground shadow-md"
    >
      {#each matches as name (name)}
        <option class="country-option" value={name}>{name}</option>
      {:else}
        <p class="px-2 py-2 text-sm text-muted-foreground">No matches</p>
      {/each}
    </nv-combobox>
    <p class="picked text-sm text-muted-foreground">
      City: {city || "none"}, country: {country || "none"}
    </p>
  </section>

  <Busy />

  <Workers />

  <Frames />

  <Graphics />

  <Media />

  <Peers />

  <NotesCard />
</main>
