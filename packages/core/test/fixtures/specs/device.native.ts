import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export type ImpactStyle = "light" | "medium" | "heavy";

/** The device's model, haptics, and battery. */
export interface Device {
  /** Plays one haptic impact. */
  haptic(style: ImpactStyle): void;
  /** The device's model name. */
  model(): string;
  /** The battery level, from 0 to 1. */
  battery(): Promise<number>;
  /** Fires once a second while something listens. */
  tick: Event<{ count: Int }>;
}

export default defineModule<Device>("Device", {
  ios: "DeviceModule",
  android: "DeviceModule",
  web: async () => import("./device.web.ts"),
});
