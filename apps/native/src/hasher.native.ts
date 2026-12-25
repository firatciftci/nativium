import type { Event } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

/** Hashes bytes on whichever thread calls it. */
export interface Hasher {
  /** Names the thread that runs the call: main or worker. */
  readonly thread: string;
  /** Adds numbers synchronously. */
  sum(values: Array<number>): number;
  /** Hashes bytes with 32-bit FNV-1a and returns the hex digest. */
  digest(data: Uint8Array): Promise<string>;
  /** Raises `offered` with the numbers, and returns what the listener answered, backward. */
  offer(values: Array<number>): Array<number>;
  offered: Event<Array<number>, Array<number>>;
  /** Raises `progress` with 1 and 2 on another thread, and then with 3 on the thread that called it. */
  overtake(): void;
  /** Fires once per half of the bytes hashed. */
  progress: Event<{ done: number }>;
}

export default defineModule<Hasher>("Hasher", {
  ios: "HasherModule",
  android: "HasherModule",
  workers: true,
  web: async () => import("./hasher.web.ts"),
});
