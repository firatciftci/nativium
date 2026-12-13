<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    role,
    ref = $bindable(null),
    child,
    children,
    ...rest
  }: {
    role: "group" | "label" | "separator" | "sub" | "sub-content";
    ref?: HTMLElement | null;
    child?: Snippet<[{ props: Record<string, unknown> }]>;
    children?: Snippet;
  } & Record<string, unknown> = $props();

  const attributes: Record<string, unknown> = $derived({
    ...rest,
    role: {
      group: "group",
      label: undefined,
      separator: "separator",
      sub: undefined,
      "sub-content": "menu",
    }[role],
    "data-nativium-menu": role,
  });
</script>

{#if child}
  {@render child({ props: attributes })}
{:else}
  <div bind:this={ref} {...attributes}>{@render children?.()}</div>
{/if}
