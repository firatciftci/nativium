import type { Int } from "@nativium/svelte/native";
import { defineModule } from "@nativium/svelte/native";
import type { Probe } from "./device.native.ts";

/** Works with probes that the Device spec declares. */
export interface Lab {
  /** Creates a probe on the native side. */
  spawn(label: string): Probe;
  /** Sums the hits of every probe. */
  weigh(probes: Array<Probe>): Int;
}

export default defineModule<Lab>("Lab", {
  web: async () => import("./lab.web.ts"),
});
