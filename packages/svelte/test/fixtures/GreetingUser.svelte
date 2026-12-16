<script lang="ts">
  import "./Greeting.svelte";

  let count = $state(3);
  let items = $state(["a", "b"]);
</script>

<button
  onclick={() => {
    count += 1;
    items = [...items, "c"];
  }}>Bump</button
>
<sn-greeting name="Ada" {count} {items}>
  <span slot="extra" class="extra">Extra</span>
  <b>Child</b>
</sn-greeting>
