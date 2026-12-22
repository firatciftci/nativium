import type { Int } from "#native/types";
import { defineView } from "#native/view";

export interface Canvas {
  props: {
    canvas: Int;
    live: boolean;
    gpu: boolean;
    direct: boolean;
    width: Int;
    height: Int;
    fit: string;
    position: Array<number>;
    rendering: string;
  };
  methods: { draw(): void; presented(): void };
}

export default defineView<Canvas>("sn.canvas", {
  ios: { uikit: "SnCanvasView" },
  android: { view: "SnCanvasView" },
  web: async () => {
    throw new Error("sn.canvas exists only in native hosts");
  },
});
