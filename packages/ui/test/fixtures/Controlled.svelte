<script lang="ts">
  import type { IsKept } from "./frameworks.ts";

  const { isKept }: { isKept: IsKept } = $props();
  let isBold = $state(false);
  let size = $state("small");
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<nv-menu open>
  <nv-menuitemcheckbox
    keepOpen
    checked={isBold}
    onclick={(event) => {
      if (isKept(event)) isBold = !isBold;
    }}
  >
    bold
  </nv-menuitemcheckbox>
  {#each ["small", "large"] as each (each)}
    <nv-menuitemradio
      keepOpen
      checked={size === each}
      onclick={(event) => {
        if (isKept(event)) size = each;
      }}
    >
      {each}
    </nv-menuitemradio>
  {/each}
</nv-menu>
<output>{isBold} {size}</output>
