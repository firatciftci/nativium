import type { Event, Int } from "@nativium/svelte/native";
import { defineView } from "@nativium/svelte/native";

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

export const { Component: MeterView } = defineView<Meter>("Meter", {
  web: async () => import("./WebMeter.svelte"),
});
