import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";
import type { Probe } from "./device.native.ts";

/** What `ask` was given, what the listener answered, and what `ask` read. */
export interface Asked {
  label: string;
  answer: string;
  total: number;
  before: Int;
  after: Int;
}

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
  /** Saves `text` as `name` after `ms` milliseconds, even when the page that asked is gone. */
  keep(name: string, text: string, ms: number): Promise<void>;
  /** The text that `keep` saved as `name`. */
  kept(name: string): string;
  /** Returns after `ms` milliseconds. On Android, the main thread does other work meanwhile, so the next page can start, and then this returns a second after it did. */
  stay(ms: number): void;
  /** Whether the sound that plays now uses the audio session's play-and-record type. */
  isCall(): boolean;
  /** Raises `asked`, and sums `data` before and after the listener answers. */
  ask(label: string, values: Array<number>, data: Uint8Array): Asked;
  /** Calls `reply` with `label` before it returns, and returns the answer. */
  relay(label: string, reply: (label: string) => string): string;
  /** Throws a NotAllowedError that says `reason`. */
  refuse(reason: string): void;
  /** Raises `noted` with "1" and "2", then "3" and `asked` with "4". On Android, "1" and "3" come from another thread. */
  overtake(): void;
  /** Raises `interrupted` from outside every call, as soon as the main thread is free. */
  interrupt(): void;
  /** From outside every call, raises `noted`, `measured` three times, `noted` again, and `interrupted`, as soon as the main thread is free. */
  burst(): void;
  /** The milliseconds that raising the first five events of `burst` took. */
  held(): number;
  noted: Event<string>;
  measured: Event<Int>;
  asked: Event<string, string>;
  interrupted: Event<void, Int>;
}

export default defineModule<Lab>("Lab", {
  ios: "LabModule",
  android: "LabModule",
  web: async () => import("./lab.web.ts"),
});
