<script lang="ts">
  import type { Snippet } from "svelte";
  import { getCheckboxGroup, getMenu, getRadioGroup } from "./state.svelte.ts";

  let {
    kind = "item",
    ref = $bindable(null),
    checked = $bindable(false),
    indeterminate = $bindable(false),
    value,
    onCheckedChange,
    onSelect,
    textValue,
    disabled = false,
    child,
    children,
    closeOnSelect = true,
    ...rest
  }: {
    kind?: "item" | "checkbox" | "radio" | "sub-trigger" | undefined;
    ref?: HTMLElement | null | undefined;
    checked?: boolean | undefined;
    indeterminate?: boolean | undefined;
    value?: string | undefined;
    onCheckedChange?: ((checked: boolean) => void) | undefined;
    onSelect?: ((event: Event) => void) | undefined;
    textValue?: string | undefined;
    disabled?: boolean | undefined;
    child?:
      | Snippet<
          [
            {
              props: Record<string, unknown>;
              checked: boolean;
              indeterminate: boolean;
            },
          ]
        >
      | undefined;
    children?:
      | Snippet<[{ checked: boolean; indeterminate: boolean }]>
      | undefined;
    closeOnSelect?: boolean | undefined;
  } & Record<string, unknown> = $props();

  const id = $props.id();
  const menu = getMenu();
  const radios = getRadioGroup();
  const boxes = getCheckboxGroup();

  const isChecked = $derived(
    kind === "radio"
      ? value != null && radios?.isChecked(value) === true
      : kind === "checkbox" && boxes != null && value != null
        ? boxes.isChecked(value)
        : checked,
  );

  function select(event: Event): boolean {
    onSelect?.(event);
    if (event.defaultPrevented) return true;
    if (kind === "radio" && value != null) radios?.choose(value);
    if (kind === "checkbox") {
      if (boxes != null && value != null) boxes.choose(value);
      else {
        checked = indeterminate || !checked;
        indeterminate = false;
        onCheckedChange?.(checked);
      }
    }
    return !closeOnSelect;
  }

  $effect(() => menu.register(id, select, kind !== "sub-trigger"));

  const attributes: Record<string, unknown> = $derived({
    ...rest,
    id,
    role: {
      item: "menuitem",
      checkbox: "menuitemcheckbox",
      radio: "menuitemradio",
      "sub-trigger": "menuitem",
    }[kind],
    "data-nativium-menu": kind,
    "data-nativium-title": textValue,
    "data-disabled": disabled ? "" : undefined,
    "aria-disabled": disabled ? "true" : undefined,
    onclick: () => {
      if (!disabled) menu.select(id);
    },
    ...(kind !== "item" &&
      kind !== "sub-trigger" && {
        "aria-checked": indeterminate ? "mixed" : isChecked,
        "data-state": indeterminate
          ? "indeterminate"
          : isChecked
            ? "checked"
            : "unchecked",
      }),
  });
</script>

{#if child}
  {@render child({ props: attributes, checked: isChecked, indeterminate })}
{:else}
  <div bind:this={ref} {...attributes}>
    {@render children?.({ checked: isChecked, indeterminate })}
  </div>
{/if}
