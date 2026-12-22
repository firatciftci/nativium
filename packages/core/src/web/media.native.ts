import type { Event, Int } from "#native/types";
import { defineView } from "#native/view";

export interface MediaMetadata {
  duration: number;
  live: boolean;
  width: number;
  height: number;
}

export interface MediaLevel {
  level: Int;
}

export interface MediaBuffered {
  buffered: Array<Array<number>>;
  seekable: Array<Array<number>>;
  done: boolean;
}

export interface MediaTime {
  time: number;
}

export interface MediaFailure {
  code: Int;
  message: string;
}

export interface MediaAction {
  action: string;
}

export interface MediaVolume {
  volume: number;
  muted: boolean;
}

export interface MediaFullscreen {
  active: boolean;
}

export interface MediaFrame {
  id: Int;
  width: Int;
  height: Int;
}

export interface MediaPicture {
  active: boolean;
  width: number;
  height: number;
}

export interface MediaQuality {
  total: Int;
  dropped: Int;
}

export interface MediaPoster {
  width: number;
  height: number;
}

export interface MediaCueRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  through: boolean;
  color: Array<number>;
  background: Array<number>;
  size: number;
  family: string;
  shadows: Array<MediaCueShadow>;
}

export interface MediaCueShadow {
  x: number;
  y: number;
  blur: number;
  color: Array<number>;
}

export interface MediaCueOutline {
  start: number;
  end: number;
  width: number;
  offset: number;
  style: string;
  color: Array<number>;
}

export interface MediaCue {
  runs: Array<MediaCueRun>;
  outlines: Array<MediaCueOutline>;
  left: number;
  width: number;
  textAlign: string;
  line: number;
  snapToLines: boolean;
  lineAlign: string;
}

export interface MediaSourceFormat {
  kind: string;
  codec: string;
  config: ArrayBuffer;
  width: number;
  height: number;
  channels: number;
  rate: number;
}

export interface Media {
  props: {
    kind: string;
    src: string;
    track: Int;
    controls: boolean;
    controlsList: string;
    poster: string;
    showPoster: boolean;
    playing: boolean;
    muted: boolean;
    volume: number;
    rate: number;
    preload: string;
    fit: string;
    position: Array<number>;
    rendering: string;
    cues: Array<MediaCue>;
    source: Int;
    tap: Int;
    sourceDuration: number;
    sourceEnded: boolean;
    sourceTracks: Int;
  };
  events: {
    metadata: Event<MediaMetadata>;
    ready: Event<MediaLevel>;
    buffered: Event<MediaBuffered>;
    time: Event<MediaTime>;
    seeked: Event<MediaTime>;
    ended: Event<void>;
    error: Event<MediaFailure>;
    user: Event<MediaAction>;
    volume: Event<MediaVolume>;
    seek: Event<MediaTime>;
    fullscreen: Event<MediaFullscreen>;
    poster: Event<MediaPoster>;
    picture: Event<MediaPicture>;
  };
  methods: {
    seek(time: number): void;
    fullscreen(isActive: boolean): void;
    frame(previous: Int): MediaFrame | null;
    pictureInPicture(isActive: boolean): void;
    quality(): MediaQuality;
    sourceFormat(track: Int, format: Int, described: MediaSourceFormat): void;
    sourceFrames(track: Int, packed: ArrayBuffer): void;
    sourceRemove(track: Int, ids: ArrayBuffer): void;
  };
}

export default defineView<Media>("sn.media", {
  ios: { uikit: "SnMediaView" },
  android: { view: "SnMediaView" },
  web: async () => {
    throw new Error("sn.media exists only in native hosts");
  },
});
