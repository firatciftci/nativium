import type { Event } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

/** A stock platform button. */
export interface Action {
  props: { text: string };
  events: { press: Event<void> };
}

export default defineView<Action>("Action", {
  ios: { swiftui: "ActionContent" },
  android: { compose: "ActionContent" },
});
