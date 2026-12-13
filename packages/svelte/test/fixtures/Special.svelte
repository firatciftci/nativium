<script lang="ts">
  import { fade, slide } from "svelte/transition";
  import Emitter from "./Emitter.svelte";

  const keys = $state<Array<string>>([]);
  let width = $state(0);
  let isOpen = $state(true);
  let height = $state(0);
  let box = $state<HTMLElement>();
  let reads = $state(0);
  const isBoxFound = $derived(
    reads > 0 && document.querySelector(".box") != null,
  );
  let pings = $state(0);
</script>

<svelte:window
  onkeydown={(event) => keys.push(`window:${event.key}`)}
  bind:innerWidth={width}
/>
<svelte:document
  onkeydowncapture={(event) => keys.push(`document:${event.key}`)}
/>
<svelte:body onkeydown={(event) => keys.push(`body:${event.key}`)} />
<svelte:head>
  <title>{keys.length} keys</title>
  <meta name="description" content="probe" />
</svelte:head>

<input class="field" />
<button class="toggle" onclick={() => (isOpen = !isOpen)}>toggle</button>
{#if isOpen}
  <p class="panel" transition:slide>open</p>
  <p in:fade>shown</p>
{/if}
<p class="keys">{keys.join(",")}</p>
<p class="width">{width}</p>
<div
  class="box"
  style="height: 37px"
  bind:this={box}
  bind:offsetHeight={height}
></div>
<p class="height">{height}</p>
<button
  class="grow"
  onclick={() => {
    box?.style.setProperty("height", "50px");
    reads += 1;
  }}>grow</button
>
<p class="probe">{isBoxFound}</p>
<Emitter
  on:ping={(event: CustomEvent<{ value: number }>) =>
    (pings += event.detail.value)}
/>
<p class="counts">{pings}</p>
