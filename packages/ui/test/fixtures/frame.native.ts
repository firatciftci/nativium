import { defineView } from "@nativium/core/native";

export interface Frame {
  props: { content: HTMLElement | null; anchor: Element | null };
}

export default defineView<Frame>("Frame", {
  ios: { uikit: "FrameView" },
  android: { view: "FrameView" },
});
