<script lang="ts">
  const { onclick }: { onclick: (event: MouseEvent) => void } = $props();
</script>

<nv-menu open>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <nv-menuitemcheckbox {onclick}>Bold</nv-menuitemcheckbox>
</nv-menu>
