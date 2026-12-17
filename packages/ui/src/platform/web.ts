import type {
  Menu,
  MenuEntry,
  MenuItem,
  PresentedView,
} from "@nativium/core/internal/native";
import type { NativeView } from "@nativium/core/native";

export const platform: "native" | "web" = "web";

export function beforeFlush(listener: () => void): void {
  void listener;
}

function untrack(): void {}

export function trackView(view: PresentedView): () => void {
  void view;
  return untrack;
}

export function raiseView(view: PresentedView): void {
  void view;
}

export function menuItems(entries: Array<MenuEntry>): Array<MenuItem> {
  void entries;
  return [];
}

export const MenuView: NativeView<Menu> = {
  supported: false,
  mount: () => null,
};
