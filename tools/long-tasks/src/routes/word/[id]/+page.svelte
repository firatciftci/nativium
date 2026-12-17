<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { word as find } from "#words";

  const word = $derived(find(Number(page.params.id)));
  const sections = Array.from({ length: 90 }, (_, index) => index + 1);
</script>

<header><a class="back" href={resolve("/", {})}>Words</a> {word.name}</header>
<main>
  <div class="hero">
    <h1>{word.name}</h1>
    <span class="sheen"></span>
  </div>
  {#each sections as index (index)}
    <section>
      <span class="avatar"></span>
      <h2>Sense {index}</h2>
      <p class="fade">{word.summary} {word.summary}</p>
      <div class="chips">
        {#each ["source", "first use", "related", "see also"] as chip (chip)}
          <span class="tag">{chip}</span>
        {/each}
      </div>
    </section>
  {/each}
</main>
