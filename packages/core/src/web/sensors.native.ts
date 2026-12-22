import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export type SensorKind =
  | "accelerometer"
  | "linear-acceleration"
  | "gravity"
  | "gyroscope"
  | "absolute-orientation"
  | "relative-orientation";

export interface SensorSample {
  kind: SensorKind;
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface SensorsHost {
  has(kind: SensorKind): boolean;
  start(kind: SensorKind, frequency: number): void;
  stop(kind: SensorKind): void;
  sampled: Event<SensorSample>;
}

export default defineModule<SensorsHost>("sn.sensors", {});
