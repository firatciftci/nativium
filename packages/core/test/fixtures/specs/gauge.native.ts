import type { Bindable, Event, Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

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
    legend: HTMLElement | null;
    pointer: Element | null;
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

export default defineView<Gauge>("Gauge", {
  ios: { uikit: "GaugeView" },
  android: { view: "GaugeView" },
  web: async () => import("./web-gauge.ts"),
});
