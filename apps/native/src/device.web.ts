import type { WebModule } from "@nativium/svelte/native";
import { NativeObject } from "@nativium/svelte/native";
import type { Device } from "./device.native.ts";

const counts = { taps: 0, producers: 0, probes: 0 };

export class Probe extends NativeObject {
  #isOpen = true;
  readonly #struck = new Set<(hits: number) => void>();
  readonly label: string;
  hits = 0;

  constructor(label: string) {
    super();
    this.label = label;
    counts.probes += 1;
  }

  hit(): number {
    this.hits += 1;
    for (const emit of this.#struck) emit(this.hits);
    return this.hits;
  }

  close(): void {
    if (!this.#isOpen) return;
    this.#isOpen = false;
    counts.probes -= 1;
  }

  observe(_type: "struck", emit: (hits: number) => void): () => void {
    this.#struck.add(emit);
    return () => this.#struck.delete(emit);
  }
}
const changes = new Set<() => void>();

export default {
  haptic: () => {
    if ("vibrate" in navigator) navigator.vibrate(10);
    counts.taps += 1;
    for (const changed of changes) changed();
  },
  model: () => "Web",
  battery: async () => 1,
  get taps() {
    return counts.taps;
  },
  count: (interval) => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let count = 0;
    return new ReadableStream<number>({
      start: (controller) => {
        counts.producers += 1;
        timer = setInterval(() => {
          count += 1;
          controller.enqueue(count);
        }, interval);
      },
      cancel: () => {
        clearInterval(timer);
        counts.producers -= 1;
      },
    });
  },
  producers: () => counts.producers,
  wait: async (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      });
    }),
  steps: async (total, step) => {
    let sum = 0;
    for (let index = 1; index <= total; index += 1) sum += step(index);
    return sum;
  },
  probes: () => counts.probes,
  same: (probe) => probe,
  team: ({ lead, size }) => [
    lead,
    ...Array.from(
      { length: size - 1 },
      (_, index) => new Probe(`member ${index}`),
    ),
  ],
  stamp: (file, when, at) =>
    new Blob(
      [`${file.name}|${file.size}|${file.type}|${when.getTime()}|${at.host}`],
      { type: "text/plain" },
    ),
  observe: (type, emit) => {
    if (type === "taps") {
      changes.add(emit);
      return () => changes.delete(emit);
    }
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      emit({ count });
    }, 1000);
    return () => clearInterval(timer);
  },
} satisfies WebModule<Device>;
