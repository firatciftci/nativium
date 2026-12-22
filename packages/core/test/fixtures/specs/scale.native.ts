import type { Event, Int } from "@nativium/core/native";
import { defineModule, NativeObject } from "@nativium/core/native";

export type Tone = "calm" | "loud";

export interface Size {
  width: Int;
  ratio: number;
  tone?: Tone;
}

export type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "grid"; cells: Int };

export declare class Dial extends NativeObject {
  turns: Int;
  constructor(limit: Int);
  turn(by: Int): void;
  close(): void;
}

/** Takes an Int in every place where one can cross. */
export interface Scale {
  level: Int;
  nudge(by: Int): void;
  later(by: Int): Promise<void>;
  sound(tone: Tone): void;
  resize(name: string, size: Size): void;
  all(values: Array<Int>): void;
  maybe(value?: Int): void;
  named(table: Record<string, Int>): void;
  draw(shape: Shape): void;
  frame(target: Element): void;
  each(step: () => Int): void;
  asked: Event<void, Int>;
}

export default defineModule<Scale>("Scale", {
  ios: "ScaleModule",
  android: "ScaleModule",
});
