import type { Int, Observed } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Taps {
  tap(): void;
  readonly taps: Observed<Int>;
}

export default defineModule<Taps>("Taps", {
  ios: "TapsModule",
  android: "TapsModule",
});
