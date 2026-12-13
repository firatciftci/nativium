<script lang="ts">
  import type { Snippet } from "svelte";
  import { NativeView } from "@nativium/core/internal/native";
  import { untrack } from "svelte";
  import { createAttachmentKey } from "svelte/attachments";
  import { nodeId } from "#shared";
  import { getMenu } from "./state.svelte.ts";

  let {
    ref = $bindable(null),
    child,
    children,
    disabled = false,
    onclick,
    ...rest
  }: {
    ref?: HTMLElement | null;
    child?: Snippet<[{ props: Record<string, unknown> }]>;
    children?: Snippet;
    disabled?: boolean | null;
    onclick?: ((event: MouseEvent) => void) | null;
  } & Record<string, unknown> = $props();

  const menu = getMenu();
  const register = createAttachmentKey();
  let view: NativeView | null = null;
  let isShown = false;

  function show(): void {
    isShown = true;
    view?.update({ open: true });
  }

  function hide(): void {
    isShown = false;
    view?.update({ open: false });
  }

  $effect(() => {
    const isOpen = menu.open;
    untrack(() => {
      if (view == null) return;
      if (isOpen && !isShown) {
        show();
        view.call("present", { items: menu.build() });
      } else if (!isOpen && isShown) {
        hide();
        view.call("dismiss");
      }
    });
  });

  function attach(node: HTMLElement): () => void {
    menu.trigger = node;
    ref = node;
    const created = new NativeView(
      "menu",
      { anchor: nodeId(node), mode: menu.kind, open: false },
      (type, detail) => {
        switch (type) {
          case "menu-request": {
            show();
            menu.open = true;
            return menu.build();
          }
          case "select": {
            const selected = menu.select(String(detail.id ?? ""));
            if (!selected.keep) {
              hide();
              menu.open = false;
            }
            return selected;
          }
          case "dismissed": {
            if (isShown) hide();
            menu.open = false;
            return null;
          }
          default: {
            return null;
          }
        }
      },
    );
    view = created;
    return () => {
      created.destroy();
      if (view === created) view = null;
      isShown = false;
      if (menu.trigger === node) menu.trigger = null;
      ref = null;
    };
  }

  const attributes: Record<string, unknown> = $derived({
    ...rest,
    "data-state": menu.open ? "open" : "closed",
    [`data-${{ dropdown: "dropdown-menu", context: "context-menu", select: "select" }[menu.kind]}-trigger`]:
      "",
    ...(menu.kind !== "context" && {
      type: "button",
      disabled,
      "aria-haspopup": menu.kind === "select" ? "listbox" : "menu",
      "aria-expanded": menu.open,
    }),
    ...(menu.kind === "select" && {
      role: "combobox",
      "data-disabled": disabled ? "" : undefined,
    }),
    ...(menu.kind === "context" && {
      "aria-actions": menu.actions.join(" ") || undefined,
      oncontextmenu: (event: MouseEvent) => {
        event.preventDefault();
        menu.open = true;
      },
    }),
    [register]: attach,
    onclick: (event: MouseEvent) => {
      onclick?.(event);
      if (menu.kind !== "context" && !event.defaultPrevented)
        menu.open = !menu.open;
    },
  });
</script>

{#if child}
  {@render child({ props: attributes })}
{:else if menu.kind !== "context"}
  <button {...attributes}>{@render children?.()}</button>
{:else}
  <div {...attributes}>{@render children?.()}</div>
{/if}
