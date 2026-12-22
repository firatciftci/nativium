import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface MediaSessionImage {
  src: string;
  sizes: string;
  type: string;
}

export interface MediaSessionState {
  isActive: boolean;
  isPlaying: boolean;
  title: string;
  artist: string;
  album: string;
  artwork: Array<MediaSessionImage>;
  actions: Array<string>;
  duration: number;
  position: number;
  rate: number;
}

export interface MediaSessionCommand {
  action: string;
  seekTime: number;
  seekOffset: number;
}

export interface MediaSessionHost {
  update(state: MediaSessionState): void;
  action: Event<MediaSessionCommand>;
}

export default defineModule<MediaSessionHost>("sn.mediasession", {});
