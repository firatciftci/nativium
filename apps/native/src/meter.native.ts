import type { Event, Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface MeterPing {
  level: number;
}

/** A level meter drawn with the platform's own views. */
export interface Meter {
  props: { level: number; label?: string };
  events: { pinged: Event<MeterPing, Int> };
  methods: {
    /** Asks the app for a number through the pinged event and returns it. */
    ping(): Int;
    /** Measures the native view's width on the main thread. */
    currentWidth(): Promise<number>;
  };
}

export default defineView<Meter>("Meter", {
  ios: { uikit: "MeterView" },
  android: { view: "MeterView" },
  web: async () => import("./meter.web.ts"),
});
