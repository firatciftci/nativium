<script lang="ts">
  let markup = $state('<b class="bold">bold</b> &amp; <i>it</i>');
</script>

<p class="host">before {@html markup} after</p>
<button
  class="swap"
  onclick={() => (markup = '<span class="swapped">x</span><!--c-->')}
  >swap</button
>
{#if markup.length > 0}
  <svg class="icon" viewBox="0 0 10 10"
    >{@html '<circle cx="5" cy="5" r="4" />'}</svg
  >
{/if}
<button class="clear" onclick={() => (markup = "")}>clear</button>
