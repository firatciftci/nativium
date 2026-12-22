import type { Event, Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface DialogDetent {
  height?: number;
  fraction?: number;
}

export interface DialogRequest {
  reason: string;
}

export interface DialogDetentChange {
  index: Int;
}

/** Presents a dialog, an alert, or a sheet over the page with the platform's own presentation while `presented` is true, and dismisses it with its animation when `presented` turns false. */
export interface NvDialog {
  props: {
    kind: string;
    presented: boolean;
    content: HTMLElement | null;
    detents: Array<DialogDetent>;
    selected: Int;
    fade: Int;
    grabber: boolean;
    modal: boolean;
    dismissible: boolean;
    backdrop: Array<number>;
  };
  events: {
    dismissRequest: Event<DialogRequest, boolean>;
    dismissed: Event<void>;
    detent: Event<DialogDetentChange>;
  };
  methods: {
    /** Acts out a user's dismissal for the driver, asking the page first. */
    userDismiss(reason: string): boolean;
  };
}

export default defineView<NvDialog>("NvDialog", {
  ios: { uikit: "DialogView" },
  android: { view: "DialogView" },
});
