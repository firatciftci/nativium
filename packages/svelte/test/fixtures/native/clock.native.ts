import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Clock {
  now(): number;
  zone(city: string): Promise<string>;
  fail(): void;
  tick: Event<{ count: Int }>;
}

export default defineModule<Clock>("Clock", {
  ios: "ClockModule",
  android: "ClockModule",
});
