import type { Event, Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface BarItem {
  id: Int;
  title: string;
  symbol: string;
  placement: string;
  priority: string;
  disabled: boolean;
}

export interface BarItemTap {
  id: Int;
}

/** Shows the page's navigation bar in the platform's own navigation container, with its title, back button, and items. */
export interface NvNavigationBar {
  props: {
    heading: string;
    subheading: string;
    back: boolean;
    items: Array<BarItem>;
  };
  events: { item: Event<BarItemTap>; back: Event<void> };
}

export default defineView<NvNavigationBar>("NvNavigationBar", {
  ios: { uikit: "NavigationBarView" },
  android: { view: "NavigationBarView" },
});
