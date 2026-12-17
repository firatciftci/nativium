<script lang="ts">
  import { resolve } from "$app/paths";
  import { fade, fly } from "svelte/transition";
  import { words } from "#words";

  const GROUPS = [
    "Part of speech",
    "Origin",
    "Era",
    "Register",
    "Field",
    "Usage",
  ];
  const OPTIONS = [
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
  ];

  let query = $state("");
  let open = $state(false);
  const picked = $state<Record<string, boolean>>({});
  let depth = $state(3);

  const entries = words.slice(0, 120);
  const matches = $derived(
    query === ""
      ? []
      : words.filter((word) => word.name.includes(query)).slice(0, 50),
  );
</script>

<header>
  <span class="title">Words</span>
  <button class="filters" aria-haspopup="dialog" onclick={() => (open = true)}
    >Filters</button
  >
</header>
<main>
  <input class="search" type="search" placeholder="Search" bind:value={query} />
  {#if matches.length > 0}
    <ul class="matches" role="listbox">
      {#each matches as word (word.id)}
        <li role="option" aria-selected="false">
          <a href={resolve("/word/[id]", { id: String(word.id) })}
            ><strong>{word.name}</strong>
            <span class="tag">{word.tags[0]}</span></a
          >
        </li>
      {/each}
    </ul>
  {/if}
  {#each entries as word (word.id)}
    <a class="entry" href={resolve("/word/[id]", { id: String(word.id) })}>
      <h2>{word.name}</h2>
      <p>{word.summary}</p>
      {#each word.tags as tag (tag)}
        <span class="tag">{tag}</span>
      {/each}
    </a>
  {/each}
</main>
{#if open}
  <div
    class="scrim"
    transition:fade={{ duration: 200 }}
    onclick={() => (open = false)}
    aria-hidden="true"
  ></div>
  <div
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label="Filters"
    transition:fly={{ y: 400, duration: 300 }}
  >
    <h2>Filters</h2>
    {#each GROUPS as group (group)}
      <fieldset>
        <legend>{group}</legend>
        {#each OPTIONS as option (option)}
          <label class="option">
            <input
              type="checkbox"
              bind:checked={picked[`${group}/${option}`]}
            />
            {option}
          </label>
        {/each}
      </fieldset>
    {/each}
    <label class="depth"
      >Depth <input type="range" min="1" max="9" bind:value={depth} />
      {depth}</label
    >
    <button class="done" onclick={() => (open = false)}>Done</button>
  </div>
{/if}
