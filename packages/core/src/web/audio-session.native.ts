import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export type AudioSessionType =
  | "auto"
  | "playback"
  | "transient"
  | "transient-solo"
  | "ambient"
  | "play-and-record";

export type AudioSessionState = "inactive" | "active" | "interrupted";

export interface AudioSessionChange {
  state: AudioSessionState;
}

export interface AudioSessionHost {
  setType(type: AudioSessionType): void;
  setActive(isActive: boolean): void;
  state: Event<AudioSessionChange>;
}

export default defineModule<AudioSessionHost>("sn.audiosession", {});
