<script lang="ts">
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let count = $state(0);
  let name = $state("");
</script>

<main>
  <h1>SvelteKit</h1>
  <button class="count" onclick={() => count++}>Count: {count}</button>
  <input class="name" bind:value={name} />
  <p class="echo">Hello, {name === "" ? "nobody" : name}</p>
  <ul>
    {#each data.items as item (item)}
      <li>{item}</li>
    {/each}
  </ul>
  <a class="about" href="/about">About</a>
</main>
