import type { Event, Int } from "#native/types";
import { defineView } from "#native/view";

export interface MenuItem {
  kind: string;
  id: string;
  title: string;
  parent: Int;
  disabled: boolean;
  destructive: boolean;
  checked: boolean;
  shortcut: string;
  icon: Element | null;
}

export interface MenuSelection {
  id: string;
}

export interface MenuReply {
  keep: boolean;
  items: Array<MenuItem>;
}

/** Shows a dropdown menu, a context menu, or a picker with the platform's own menus. */
export interface Menu {
  props: { anchor: Element | null; mode: string };
  events: {
    request: Event<void, Array<MenuItem>>;
    select: Event<MenuSelection, MenuReply>;
    dismissed: Event<void>;
  };
  methods: {
    /** Opens the menu with these items. */
    show(items: Array<MenuItem>): void;
    /** Closes the menu. */
    dismiss(): void;
    /** Acts out a long press or a tap that opens the menu, for the driver. */
    userOpen(): void;
    /** Acts out choosing an item, by id or else by title, for the driver. */
    userSelect(id: string, title: string): void;
    /** Acts out a user's dismissal for the driver. */
    userDismiss(): boolean;
  };
}

export default defineView<Menu>("sn.menu", {
  ios: { uikit: "SnMenuView" },
  android: { view: "SnMenuView" },
  web: async () => {
    throw new Error("sn.menu exists only in native hosts");
  },
});
