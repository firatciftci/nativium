import type { Bindable, Event } from "@nativium/svelte/native";
import { defineView } from "@nativium/svelte/native";

export interface DialChange {
  value: number;
}

export interface Dial {
  props: { value: Bindable<number>; label: string };
  events: { change: Event<DialChange>; confirm: Event<DialChange, boolean> };
  methods: { peek(): number; reset(to: number): Promise<string> };
}

export const { attach: dial, Component: DialView } = defineView<Dial>("Dial", {
  ios: { swiftui: "DialContent" },
  android: { compose: "DialContent" },
  web: async () => import("./WebDial.svelte"),
});
