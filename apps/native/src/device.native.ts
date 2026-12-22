import type { Event, Int, Observed } from "@nativium/core/native";
import { defineModule, NativeObject } from "@nativium/core/native";

export type ImpactStyle = "light" | "medium" | "heavy";

/** A small native object that counts hits, for checking object lifetimes. */
export declare class Probe extends NativeObject {
  /** The label it was created with. */
  readonly label: string;
  /** How many times `hit` ran. */
  readonly hits: Observed<Int>;
  /** Fires after each hit with the new count. */
  struck: Event<Int>;
  constructor(label: string);
  /** Counts one hit and fires `struck`. */
  hit(): Int;
  /** Releases the native object. */
  close(): void;
}

/** A probe and the size of the team it leads. */
export interface Roster {
  lead: Probe;
  size: Int;
}

/** The device's model, haptics, and battery. */
export interface Device {
  /** Plays one haptic impact. */
  haptic(style: ImpactStyle): void;
  /** The device's model name. */
  model(): string;
  /** The battery level, from 0 to 1. */
  battery(): Promise<number>;
  /** How many haptic impacts have played, kept current while observed. */
  readonly taps: Observed<Int>;
  /** Counts up every `interval` milliseconds until the reader cancels. */
  count(interval: number, signal?: AbortSignal): ReadableStream<Int>;
  /** How many count streams are producing values. */
  producers(): Int;
  /** Resolves after `ms` milliseconds. Aborting rejects it and stops the timer. */
  wait(ms: number, signal?: AbortSignal): Promise<void>;
  /** Calls `step` with each number from 1 to `total` and sums what it returns. */
  steps(total: Int, step: (index: Int) => Int): Promise<Int>;
  /** How many native probes are alive. */
  probes(): Int;
  /** Returns the probe it was given. */
  same(probe: Probe): Probe;
  /** Returns the roster's lead followed by new probes, `size` in all. */
  team(roster: Roster): Array<Probe>;
  /** Describes a file, a date, and a URL in one text blob. */
  stamp(file: File, when: Date, at: URL): Blob;
  /** Fires once a second while something listens. */
  tick: Event<{ count: Int }>;
}

export default defineModule<Device>("Device", {
  ios: "DeviceModule",
  android: "DeviceModule",
  web: async () => import("./device.web.ts"),
});
