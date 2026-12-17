import type { Event } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface PopoverRequest {
  reason: string;
}

/** Presents a popover next to its anchor with the platform's own presentation. */
export interface NvPopover {
  props: {
    content: HTMLElement | null;
    anchor: Element | null;
    side: string;
    align: string;
    sideOffset: number;
    alignOffset: number;
    haptic: boolean;
  };
  events: {
    dismissRequest: Event<PopoverRequest, boolean>;
    dismissed: Event<void>;
  };
  methods: {
    /** Dismisses the popover with its animation. */
    dismiss(): void;
    /** Acts out a user's dismissal for the driver, asking the page first. */
    userDismiss(reason: string): boolean;
  };
}

export default defineView<NvPopover>("NvPopover");
