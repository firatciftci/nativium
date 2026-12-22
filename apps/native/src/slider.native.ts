import type { Bindable, Event } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface SliderChange {
  value: number;
}

/** A platform slider. */
export interface Slider {
  props: {
    value: Bindable<number>;
    min: number;
    max: number;
    step: number;
    label: string;
  };
  events: { change: Event<SliderChange> };
  methods: { reset(): void };
}

export default defineView<Slider>("Slider", {
  ios: { swiftui: "SliderContent" },
  android: { compose: "SliderContent" },
});
