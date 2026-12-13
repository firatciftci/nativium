import type { WebModule } from "@nativium/core/native";
import type { Device } from "./device.native.ts";

export default {
  haptic: () => {
    navigator.vibrate(10);
  },
  model: () => "Web",
  battery: async () => 1,
  observe: (_, emit) => {
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      emit({ count });
    }, 1000);
    return () => clearInterval(timer);
  },
} satisfies WebModule<Device>;
