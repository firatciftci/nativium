import type { NativeDetail } from "@nativium/core/internal/native";
import { NativeView } from "@nativium/core/internal/native";
import { untrack } from "svelte";
import { createAttachmentKey } from "svelte/attachments";
import { nodeId } from "./shared.ts";

const FALLBACK = 1000;
const inerted = new WeakMap<Element, number>();

function inertOutside(surface: Element): () => void {
  const targets = [...document.body.children].filter(
    (child) =>
      !child.contains(surface) &&
      (inerted.has(child) || !child.hasAttribute("inert")),
  );
  for (const target of targets) {
    inerted.set(target, (inerted.get(target) ?? 0) + 1);
    target.setAttribute("inert", "");
  }
  return () => {
    for (const target of targets) {
      const count = (inerted.get(target) ?? 1) - 1;
      if (count > 0) inerted.set(target, count);
      else {
        inerted.delete(target);
        target.removeAttribute("inert");
      }
    }
  };
}

type Options = {
  name: () => string;
  props: () => NativeDetail;
  isModal?: () => boolean;
  request: (reason: string) => boolean;
  onEvent?: (type: string, detail: NativeDetail) => unknown;
  onDismissed?: () => void;
};

export class Presentation {
  private view: NativeView | null = null;
  private restore: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: Options;
  presented = $state(false);
  generation = $state(0);
  readonly key = createAttachmentKey();

  readonly attach = (element: Element): (() => void) => {
    const view = new NativeView(
      untrack(this.options.name),
      { ...untrack(this.options.props), surface: nodeId(element) },
      (type, detail) => this.event(type, detail),
    );
    this.view = view;
    this.presented = true;
    if (this.options.isModal?.() === true) {
      const previous = document.activeElement;
      const lift = inertOutside(element);
      this.restore = () => {
        lift();
        const current = document.activeElement;
        if (
          previous instanceof HTMLElement &&
          previous !== document.body &&
          (current == null ||
            current === document.body ||
            element.contains(current))
        )
          previous.focus();
      };
    }
    return () => {
      this.lift();
      this.clear();
      view.destroy();
      if (this.view === view) this.view = null;
    };
  };

  readonly follow = (isOpen: boolean): void => {
    if (!isOpen) this.dismiss();
  };

  constructor(options: Options) {
    this.options = options;
    $effect(() => {
      const props = options.props();
      untrack(() => this.view?.update(props));
    });
  }

  private lift(): void {
    const restore = this.restore;
    this.restore = null;
    restore?.();
  }

  private event(type: string, detail: NativeDetail): unknown {
    switch (type) {
      case "dismiss-request": {
        return this.options.request(String(detail.reason ?? "outside"));
      }
      case "dismissed": {
        this.finish();
        return null;
      }
      default: {
        return this.options.onEvent?.(type, detail) ?? null;
      }
    }
  }

  private finish(): void {
    this.clear();
    if (!this.presented) return;
    this.presented = false;
    this.generation += 1;
    this.options.onDismissed?.();
  }

  private clear(): void {
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
  }

  dismiss(): void {
    this.lift();
    if (this.view == null || this.timer != null) return;
    this.view.call("dismiss");
    this.timer = setTimeout(() => {
      this.finish();
    }, FALLBACK);
  }
}
