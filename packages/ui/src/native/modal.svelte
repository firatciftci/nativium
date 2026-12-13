<script lang="ts">
  import type { NativeDetail } from "@nativium/core/internal/native";
  import type { DialogContentProps } from "bits-ui";
  import { AlertDialog, Dialog } from "bits-ui";
  import { createAttachmentKey } from "svelte/attachments";
  import { Presentation } from "./presentation.svelte.ts";
  import { shouldDismiss } from "./shared.ts";

  let {
    kind,
    native = () => ({}),
    isDismissible = () => true,
    onNativeEvent,
    ref = $bindable(null),
    child,
    children,
    forceMount = false,
    interactOutsideBehavior = kind === "alert" ? "ignore" : "close",
    escapeKeydownBehavior = "close",
    onInteractOutside,
    onEscapeKeydown,
    ...rest
  }: DialogContentProps & {
    kind: "dialog" | "alert" | "sheet";
    native?: (() => NativeDetail) | undefined;
    isDismissible?: (() => boolean) | undefined;
    onNativeEvent?:
      | ((type: string, detail: NativeDetail) => unknown)
      | undefined;
  } = $props();

  let closer = $state<HTMLElement | null>(null);
  const follow = createAttachmentKey();
  const presentation = new Presentation({
    name: () => kind,
    props: () => native(),
    isModal: () => native().modal !== false,
    request: (reason) => {
      if (
        !isDismissible() ||
        !shouldDismiss(reason, {
          onInteractOutside,
          onEscapeKeydown,
          interactOutsideBehavior,
          escapeKeydownBehavior,
        })
      )
        return false;
      closer?.click();
      return true;
    },
    onEvent: (type, detail) => onNativeEvent?.(type, detail),
  });
  const passthrough: Record<string, unknown> = $derived(rest);
</script>

{#snippet surface({
  props,
  open,
}: {
  props: Record<string, unknown>;
  open: boolean;
})}
  {#if open || presentation.presented || forceMount}
    {#key presentation.generation}
      {const attributes: Record<string, unknown> = $derived({
        ...props,
        "data-nativium-surface": kind === "alert" ? "fit" : "fill",
        [presentation.key]: presentation.attach,
        [follow]: () => presentation.follow(open),
      })}
      {#if child}
        {@render child({ props: attributes, open })}
      {:else}
        <div {...attributes}>{@render children?.()}</div>
      {/if}
    {/key}
    {#if kind === "alert"}
      <AlertDialog.Cancel
        hidden
        aria-hidden="true"
        tabindex={-1}
        bind:ref={closer}
      />
    {:else}
      <Dialog.Close hidden aria-hidden="true" tabindex={-1} bind:ref={closer} />
    {/if}
  {/if}
{/snippet}

{#if kind === "alert"}
  <AlertDialog.Content
    bind:ref
    forceMount
    {interactOutsideBehavior}
    {escapeKeydownBehavior}
    onInteractOutside={(event) => onInteractOutside?.(event)}
    onEscapeKeydown={(event) => onEscapeKeydown?.(event)}
    {...passthrough}
    child={surface}
  />
{:else}
  <Dialog.Content
    bind:ref
    forceMount
    {interactOutsideBehavior}
    {escapeKeydownBehavior}
    onInteractOutside={(event) => onInteractOutside?.(event)}
    onEscapeKeydown={(event) => onEscapeKeydown?.(event)}
    {...passthrough}
    child={surface}
  />
{/if}
