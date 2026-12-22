import type { Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";
import type { Probe } from "./device.native.ts";

/** Works with probes that the Device spec declares. */
export interface Lab {
  /** Creates a probe on the native side. */
  spawn(label: string): Probe;
  /** Sums the hits of every probe. */
  weigh(probes: Array<Probe>): Int;
  /** Resolves with `label` after `ms` milliseconds, even when the page that asked is gone. */
  finish(label: string, ms: number): Promise<string>;
  /** Sends `label` every `ms` milliseconds. A wait that started always ends, even when the page is gone. */
  trickle(label: string, ms: number): ReadableStream<string>;
}

export default defineModule<Lab>("Lab", {
  ios: "LabModule",
  android: "LabModule",
  web: async () => import("./lab.web.ts"),
});
