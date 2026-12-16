<script lang="ts">
  import { DialView } from "./dial.native.ts";

  let dial: ReturnType<typeof DialView> | undefined = $state();
  let shown = $state(true);
  let value = $state(1);
  let result = $state("");
</script>

<div class="row" style="display: flex; align-items: flex-start">
  {#if shown}
    <DialView bind:this={dial} bind:value class="dial" label="Sized" />
  {/if}
</div>
<button
  class="reset"
  onclick={async () => {
    if (dial == null) return;
    result = `${dial.peek()} ${await dial.reset(2)}`;
  }}>Reset</button
>
<button class="hide" onclick={() => (shown = false)}>Hide</button>
<p class="result">{result}|{value}</p>
