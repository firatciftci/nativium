import type { Bindable, Event } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface Probe {
  props: {
    value: Bindable<number>;
    max: number;
    label: string;
    disabled: boolean;
  };
  events: {
    change: Event<{ value: number }>;
    commit: Event<{ value: number }, boolean>;
  };
  methods: { reset(): void };
}

export default defineView<Probe>("Probe", {
  ios: { uikit: "ProbeView" },
  android: { view: "ProbeView" },
});
