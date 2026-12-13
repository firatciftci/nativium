import type { Bindable, Event } from "@nativium/svelte/native";
import { defineView } from "@nativium/svelte/native";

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

export const { attach: slider, Component: SliderView } = defineView<Slider>(
  "Slider",
  { web: async () => import("./WebSlider.svelte") },
);
