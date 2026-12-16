<script lang="ts">
  import Effects from "./Effects.svelte";
  import Plain from "./Plain.svelte";

  let isPlain = $state(false);
  const Page = $derived(isPlain ? Plain : Effects);
</script>

<button onclick={() => (isPlain = true)}>Swap</button>
<Page />
