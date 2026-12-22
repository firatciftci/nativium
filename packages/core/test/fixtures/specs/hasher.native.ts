import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Digest {
  hex: string;
  length: Int;
}

/** Hashes bytes off the main thread. */
export interface Hasher {
  readonly thread: string;
  sum(values: Array<number>): number;
  digest(data: Uint8Array): Promise<Digest>;
  progress: Event<{ done: number }>;
}

export default defineModule<Hasher>("Hasher", {
  ios: "HasherModule",
  android: "HasherModule",
  workers: true,
});
