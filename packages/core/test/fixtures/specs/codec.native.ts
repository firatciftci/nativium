import type { Event } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Sample {
  r: string;
  w: Array<number>;
  x: Quaternion | null;
  value: boolean;
}

export interface Codec {
  echo(sample: Sample): Sample;
  mix(r: number, w: string, value: Quaternion): Promise<Quaternion>;
  sampled: Event<Sample>;
}

export default defineModule<Codec>("Codec", {
  ios: "CodecModule",
  android: "CodecModule",
});
