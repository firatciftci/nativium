import type { Event, Int } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export type CaptureKind = "audioinput" | "videoinput";

export type CapturePermission = "camera" | "microphone";

export type CaptureState = "granted" | "denied" | "prompt";

export interface CaptureSource {
  kind: CaptureKind;
  id: string;
  label: string;
  group: string;
  facing: string;
  formats: Array<Array<number>>;
}

export interface CaptureRequest {
  width: Int;
  height: Int;
  sourceWidth: Int;
  sourceHeight: Int;
  frameRate: number;
  sampleRate: Int;
  channelCount: Int;
  isProcessed: boolean;
}

export interface CaptureHost {
  sources(): Array<CaptureSource>;
  open(id: string, request: CaptureRequest): Int;
  reconfigure(track: Int, request: CaptureRequest): boolean;
  permission(name: CapturePermission, isAsking: boolean): Promise<CaptureState>;
  changed: Event<Int>;
}

export default defineModule<CaptureHost>("sn.capture", {});
