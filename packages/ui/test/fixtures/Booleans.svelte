<script lang="ts">
  import { state } from "./state.svelte.ts";

  const { name }: { name: string } = $props();
  const value = $derived(state.value);
</script>

{#if name === "nonModal"}
  <nv-sheet nonModal={value}></nv-sheet>
{:else if name === "nonmodal"}
  <nv-sheet nonmodal={value}></nv-sheet>
{:else if name === "open"}
  <nv-sheet open={value}></nv-sheet>
{:else if name === "keepOpen"}
  <nv-menuitemcheckbox keepOpen={value}></nv-menuitemcheckbox>
{:else if name === "keepopen"}
  <nv-menuitemcheckbox keepopen={value}></nv-menuitemcheckbox>
{:else if name === "checked"}
  <nv-menuitemcheckbox checked={value}></nv-menuitemcheckbox>
{:else if name === "destructive"}
  <nv-menuitemcheckbox destructive={value}></nv-menuitemcheckbox>
{:else if name === "disabled"}
  <nv-menuitemcheckbox disabled={value}></nv-menuitemcheckbox>
{:else if name === "context"}
  <nv-menu context={value}></nv-menu>
{:else if name === "multiple"}
  <nv-select multiple={value}></nv-select>
{:else if name === "required"}
  <nv-select required={value}></nv-select>
{:else if name === "backHidden"}
  <nv-navigation-bar backHidden={value}></nv-navigation-bar>
{:else if name === "backhidden"}
  <nv-navigation-bar backhidden={value}></nv-navigation-bar>
{/if}
