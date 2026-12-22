import type { Bindable, Event, Int } from "@nativium/svelte/native";
import { defineView } from "@nativium/svelte/native";

export interface GaugeChange {
  level: number;
}

export type GaugeTone = "calm" | "loud";

/** A gauge drawn by the platform. */
export interface Gauge {
  props: {
    level: Bindable<number, "settle">;
    tone: GaugeTone;
    caption?: string;
  };
  events: {
    settle: Event<GaugeChange>;
    /** Asks the app whether a level is allowed. */
    check: Event<GaugeChange, boolean>;
    tapped: Event<void>;
  };
  methods: {
    /** Moves the needle. */
    nudge(by: Int): void;
    measure(): Promise<number>;
  };
}

export const { attach: gauge, Component: GaugeView } = defineView<Gauge>(
  "Gauge",
  {
    ios: { uikit: "GaugeView" },
    android: { view: "GaugeView" },
    web: async () => import("./WebGauge.svelte"),
  },
);
