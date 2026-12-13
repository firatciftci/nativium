<script lang="ts">
  import { Combobox } from "@nativium/ui/internal/bits";

  const fruits = ["Apple", "Apricot", "Banana", "Blueberry", "Cherry"];
  let value = $state("");
  let open = $state(false);
  let query = $state("");
  const filtered = $derived(
    fruits.filter((fruit) => fruit.toLowerCase().includes(query.toLowerCase())),
  );
</script>

<div style="height: 440px"></div>
<Combobox.Root type="single" bind:value bind:open>
  <Combobox.Input
    class="fruit-input"
    style="height: 40px; width: 200px"
    oninput={(event) => (query = event.currentTarget.value)}
  />
  <Combobox.Portal>
    <Combobox.Content
      class="fruit-list"
      style="width: 200px; background: white"
      sideOffset={4}
    >
      {#each filtered as fruit (fruit)}
        <Combobox.Item
          class="fruit-option"
          value={fruit}
          label={fruit}
          style="height: 32px">{fruit}</Combobox.Item
        >
      {/each}
    </Combobox.Content>
  </Combobox.Portal>
</Combobox.Root>
<p class="state">{value || "-"}</p>
