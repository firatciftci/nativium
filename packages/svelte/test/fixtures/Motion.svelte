<script lang="ts">
  import { flip } from "svelte/animate";
  import { fade, fly, scale } from "svelte/transition";

  let isOn = $state(false);
  let isShown = $state(false);
  let isOuter = $state(true);
  let items = $state([1, 2, 3]);
</script>

<button class="toggle" onclick={() => (isOn = !isOn)}>toggle</button>
<button class="show" onclick={() => (isShown = !isShown)}>show</button>
<button class="outer" onclick={() => (isOuter = !isOuter)}>outer</button>
<button class="shuffle" onclick={() => (items = [3, 1, 2])}>shuffle</button>
<div class={["swatch", { on: isOn }]}>swatch</div>
<div class="spinner">spin</div>
{#if isShown}
  <p
    class="flier"
    in:fly={{ y: 20, duration: 200 }}
    out:scale={{ duration: 100 }}
  >
    fly
  </p>
{/if}
{#if isOuter}
  <section>
    {#if isOuter}
      <p class="global" transition:fade|global={{ duration: 100 }}>global</p>
    {/if}
  </section>
{/if}
<ul>
  {#each items as item (item)}
    <li animate:flip={{ duration: 100 }}>{item}</li>
  {/each}
</ul>

<style>
  .swatch {
    opacity: 1;
    transition: opacity 100ms linear;
  }

  .swatch.on {
    opacity: 0;
  }

  .spinner {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      rotate: 360deg;
    }
  }

  li {
    height: 20px;
  }
</style>
