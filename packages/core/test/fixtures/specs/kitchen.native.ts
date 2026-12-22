import type { Event, Int, Latest, Observed } from "@nativium/core/native";
import { defineModule, NativeObject } from "@nativium/core/native";

export type Mode = "fast" | "slow-motion";

export interface Point {
  x: number;
  y: number;
}

export type Shape =
  | { kind: "circle"; center: Point; radius: number }
  | { kind: "square"; side: number };

export interface Take {
  session: Session;
  marks: Array<Session>;
}

/** A recording session. */
export declare class Session extends NativeObject {
  readonly name: string;
  rate: number;
  readonly state: Observed<Mode>;
  level: Event<number>;
  constructor(name: string, limit?: Int);
  start(data: Uint8Array): Promise<void>;
  stop(): Promise<Blob>;
  next(): Session | null;
  siblings(): Array<Session>;
  close(): void;
}

/**
Exercises every type the generators handle.
*/
export interface Kitchen {
  /** Adds two numbers. */
  add(a: number, b: number): number;
  count(items: Array<string>): Int;
  mode(): Mode;
  setMode(mode: Mode, isStrict: boolean): void;
  area(shape: Shape): number;
  shapes(): Array<Shape>;
  lookup(table: Record<string, number>, key?: string): number | null;
  bytes(data: Uint8Array): ArrayBuffer;
  echo(value: unknown): unknown;
  load(url: string): Promise<Array<Point>>;
  pause(ms: number, signal?: AbortSignal): Promise<void>;
  ticks(interval: number, signal?: AbortSignal): ReadableStream<Int>;
  headings(): ReadableStream<Latest<Point>>;
  each(items: Array<string>, isKept: (item: string) => boolean): Int;
  ping(done: () => void): Promise<void>;
  big(value: bigint): bigint;
  open(name: string): Session;
  join(first: Session, second?: Session): Int;
  stamp(file: File, when: Date, at: URL): Promise<File>;
  takes(all: Record<string, Session>): Promise<Array<Take>>;
  readonly version: string;
  volume: number;
  readonly level: Observed<number>;
  moved: Event<Point>;
  ready: Event<void>;
  cut: Event<Take>;
}

export default defineModule<Kitchen>("Kitchen", {
  ios: "KitchenModule",
  android: "KitchenModule",
});
