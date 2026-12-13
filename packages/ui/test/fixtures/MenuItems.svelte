<script lang="ts">
  import { DropdownMenu } from "@nativium/ui/internal/bits";

  let wrap = $state(false);
  let grid = $state(true);
  let locked = $state(false);
  let size = $state("medium");
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger class="trigger">View</DropdownMenu.Trigger>
  <DropdownMenu.Content>
    <DropdownMenu.CheckboxItem bind:checked={wrap} closeOnSelect={false}
      >Wrap</DropdownMenu.CheckboxItem
    >
    <DropdownMenu.CheckboxItem
      bind:checked={grid}
      indeterminate
      closeOnSelect={false}>Grid</DropdownMenu.CheckboxItem
    >
    <DropdownMenu.CheckboxItem
      bind:checked={locked}
      onSelect={(event) => event.preventDefault()}
      >Locked</DropdownMenu.CheckboxItem
    >
    <DropdownMenu.RadioGroup bind:value={size}>
      <DropdownMenu.RadioItem value="small" closeOnSelect={false}
        >Small</DropdownMenu.RadioItem
      >
      <DropdownMenu.RadioItem value="medium" closeOnSelect={false}
        >Medium</DropdownMenu.RadioItem
      >
    </DropdownMenu.RadioGroup>
    <DropdownMenu.Item onSelect={() => (wrap = false)}>Reset</DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>

<p class="state">{wrap} {grid} {locked} {size}</p>
