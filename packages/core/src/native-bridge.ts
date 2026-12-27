import type { MenuEntry } from "./native-types.ts";
import type { MenuItem } from "./web/menu.native.ts";
import { slots, SNElement } from "./renderer.ts";

export function nodeIdOf(element: object | null): number | null {
  return element instanceof SNElement ? slots(element).nodeId : null;
}

export const VIEW_ATTRIBUTE = "data-nativium-view";
export const SURFACE_ATTRIBUTE = "data-nativium-surface";

export type PresentedView = {
  readonly name: string;
  readonly surface: HTMLElement | null;
  readonly anchor: Element | null;
  readonly mode: string | null;
  isOpen: () => boolean;
  userDismiss: (reason: string) => boolean;
  userOpen?: () => void;
  userSelect?: (id: string, title: string) => void;
};

const presented = new Set<PresentedView>();

export function trackView(view: PresentedView): () => void {
  presented.add(view);
  return () => {
    presented.delete(view);
  };
}

export function raiseView(view: PresentedView): void {
  if (!presented.delete(view)) return;
  presented.add(view);
}

export function presentedViews(): Array<PresentedView> {
  return [...presented];
}

export function menuItems(entries: Array<MenuEntry>): Array<MenuItem> {
  const items: Array<MenuItem> = [];
  const add = (list: Array<MenuEntry>, parent: number): void => {
    for (const entry of list) {
      const index = items.length;
      items.push({
        kind: entry.kind,
        id: entry.kind === "section" ? "" : entry.id,
        title: entry.title ?? "",
        parent,
        disabled: entry.kind !== "section" && entry.disabled === true,
        destructive:
          entry.kind !== "section" &&
          entry.kind !== "submenu" &&
          entry.destructive === true,
        checked:
          entry.kind !== "section" &&
          entry.kind !== "submenu" &&
          entry.checked === true,
        shortcut:
          entry.kind === "section" || entry.kind === "submenu"
            ? ""
            : (entry.shortcut ?? ""),
        icon: entry.kind === "section" ? null : (entry.icon ?? null),
      });
      if (entry.kind === "section" || entry.kind === "submenu")
        add(entry.children, index);
    }
  };
  add(entries, -1);
  return items;
}

export type { MenuEntry } from "./native-types.ts";
export { mountView } from "./native/view.ts";
export { beforeFlush } from "./renderer.ts";
export { default as MenuView } from "./web/menu.native.ts";
export type {
  Menu,
  MenuItem,
  MenuReply,
  MenuShowing,
} from "./web/menu.native.ts";
