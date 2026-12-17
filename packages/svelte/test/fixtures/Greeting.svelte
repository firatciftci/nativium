<svelte:options
  customElement={{ tag: "sn-greeting", props: { count: { type: "Number" } } }}
/>

<script lang="ts">
  const {
    name = "world",
    count = 0,
    items = [],
  }: { name?: string; count?: number; items?: Array<string> } = $props();
</script>

<p class="line">Hello {name} {count} {items.length}</p>
<slot name="extra"></slot>
<slot></slot>

<style>
  .line {
    margin: 0;
    padding-top: 7px;
  }
</style>
