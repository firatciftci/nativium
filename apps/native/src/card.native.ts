import { defineView } from "@nativium/core/native";

export interface Card {
  props: { content: HTMLElement | null };
}

export default defineView<Card>("Card", {
  ios: { swiftui: "CardContent" },
  android: { compose: "CardContent" },
});
