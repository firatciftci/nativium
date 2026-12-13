<script lang="ts">
  import { Select } from "@nativium/ui/internal/bits";

  let fruit = $state("apple");
  let toppings = $state<Array<string>>([]);
  let changes = $state<Array<string>>([]);
</script>

<form>
  <Select.Root
    type="single"
    name="fruit"
    bind:value={fruit}
    onValueChange={(value: string) => (changes = [...changes, value])}
  >
    <Select.Trigger class="fruit-trigger">
      <Select.Value class="fruit-value" placeholder="Pick a fruit" />
    </Select.Trigger>
    <Select.Portal>
      <Select.Content>
        <Select.Viewport>
          <Select.Group>
            <Select.GroupHeading>Fruits</Select.GroupHeading>
            <Select.Item value="apple" label="Apple">Apple</Select.Item>
            <Select.Item value="banana" label="Banana">Banana</Select.Item>
            <Select.Item value="cherry" label="Cherry" disabled
              >Cherry</Select.Item
            >
          </Select.Group>
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>

  <Select.Root type="multiple" bind:value={toppings}>
    <Select.Trigger class="toppings-trigger">
      <Select.Value class="toppings-value" placeholder="No toppings" />
    </Select.Trigger>
    <Select.Content>
      <Select.Item value="nuts" label="Nuts">
        {#snippet children({ selected })}
          <span aria-hidden="true">{selected ? "✓" : ""}</span>Nuts
        {/snippet}
      </Select.Item>
      <Select.Item value="honey" label="Honey">Honey</Select.Item>
    </Select.Content>
  </Select.Root>
</form>

<p class="state">
  {fruit}
  {toppings.join("+") || "none"}
  {changes.join(",") || "-"}
</p>
