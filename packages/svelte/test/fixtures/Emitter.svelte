<script lang="ts">
  import { createEventDispatcher } from "svelte";

  const dispatch = createEventDispatcher<{ ping: { value: number } }>();
  let count = $state(0);
</script>

<!-- svelte-ignore event_directive_deprecated -->
<button
  class="emit"
  on:click|preventDefault={() => {
    count += 1;
    dispatch("ping", { value: 7 });
  }}>emit</button
>
<p class="emitted">{count}</p>
