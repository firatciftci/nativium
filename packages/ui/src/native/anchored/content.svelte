<script lang="ts">
  import type { Snippet } from "svelte";
  import { createAttachmentKey } from "svelte/attachments";
  import type { Behavior } from "#shared";
  import { Presentation } from "#presentation";
  import { nodeId, shouldDismiss } from "#shared";
  import { getAnchored } from "./state.svelte.ts";

  const FLOATING = new Set([
    "arrowPadding",
    "avoidCollisions",
    "collisionBoundary",
    "collisionPadding",
    "sticky",
    "hideWhenDetached",
    "updatePositionStrategy",
    "strategy",
    "preventScroll",
    "customAnchor",
    "trapFocus",
    "onOpenAutoFocus",
    "onCloseAutoFocus",
    "forceMount",
    "onFocusOutside",
    "loop",
    "preventOverflowTextSelection",
    "isValidEvent",
    "dir",
  ]);

  let {
    ref = $bindable(null),
    side,
    sideOffset = 0,
    align = "center",
    alignOffset = 0,
    onInteractOutside,
    onEscapeKeydown,
    interactOutsideBehavior = "close",
    escapeKeydownBehavior = "close",
    child,
    children,
    ...rest
  }: {
    ref?: HTMLElement | null;
    side?: "top" | "right" | "bottom" | "left";
    sideOffset?: number;
    align?: "start" | "center" | "end";
    alignOffset?: number;
    onInteractOutside?: (event: PointerEvent) => void;
    onEscapeKeydown?: (event: KeyboardEvent) => void;
    interactOutsideBehavior?: Behavior;
    escapeKeydownBehavior?: Behavior;
    child?: Snippet<[{ props: Record<string, unknown>; open: boolean }]>;
    children?: Snippet;
  } & Record<string, unknown> = $props();

  const anchored = getAnchored();
  const follow = createAttachmentKey();
  const register = createAttachmentKey();
  const placement = $derived(
    side ?? (anchored.kind === "tooltip" ? "top" : "bottom"),
  );
  const presentation = new Presentation({
    name: () => "popover",
    props: () => ({
      anchor: nodeId(anchored.trigger),
      side: placement,
      align,
      sideOffset,
      alignOffset,
      arrow: anchored.hasArrow,
      haptic: anchored.kind !== "popover",
    }),
    request: (reason) => {
      if (
        !shouldDismiss(reason, {
          onInteractOutside,
          onEscapeKeydown,
          interactOutsideBehavior,
          escapeKeydownBehavior,
        })
      )
        return false;
      anchored.open = false;
      return true;
    },
  });
  const passed = $derived(
    Object.fromEntries(
      Object.entries(rest).filter(([key]) => !FLOATING.has(key)),
    ),
  );
</script>

{#if anchored.open || presentation.presented}
  {#key presentation.generation}
    {const attributes: Record<string, unknown> = $derived({
      ...passed,
      id: anchored.contentId,
      role: anchored.kind === "popover" ? "dialog" : undefined,
      tabindex: anchored.kind === "tooltip" ? undefined : -1,
      "data-state": anchored.open
        ? anchored.kind === "tooltip"
          ? "delayed-open"
          : "open"
        : "closed",
      "data-side": placement,
      "data-align": align,
      [`data-${anchored.kind}-content`]: "",
      "data-nativium-surface": "fit",
      [presentation.key]: presentation.attach,
      [follow]: () => presentation.follow(anchored.open),
      [register]: (node: HTMLElement) => {
        ref = node;
        return () => {
          ref = null;
        };
      },
    })}
    {#if child}
      {@render child({ props: attributes, open: anchored.open })}
    {:else}
      <div {...attributes}>{@render children?.()}</div>
    {/if}
  {/key}
{/if}
