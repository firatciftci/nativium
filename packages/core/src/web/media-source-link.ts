import { DOMException } from "./events.ts";
import { idl, slotted } from "./idl.ts";

export type SourceFormat = {
  kind: string;
  codec: string;
  config: ArrayBuffer;
  width: number;
  height: number;
  channels: number;
  rate: number;
};

export type SourceOutput = {
  format: (track: number, format: number, described: SourceFormat) => void;
  frames: (track: number, packed: ArrayBuffer) => void;
  remove: (track: number, ids: ArrayBuffer) => void;
};

export type SourceSink = {
  output: () => SourceOutput | null;
  durationChanged: (duration: number) => void;
  initialized: (duration: number) => void;
  changed: () => void;
  failed: (code: number, message: string) => void;
};

export type SourceLink = {
  attach: (sink: SourceSink) => boolean;
  detach: () => void;
  duration: () => number;
  buffered: () => Array<[number, number]>;
  seekable: () => Array<[number, number]>;
  isEnded: () => boolean;
  tracks: () => number;
  videoSizes: () => Array<[number, number, number]>;
};

export type SourceState = {
  duration: number;
  buffered: Array<[number, number]>;
  seekable: Array<[number, number]>;
  isEnded: boolean;
  tracks: number;
  sizes: Array<[number, number, number]>;
};

export const CLOSED_STATE: SourceState = {
  duration: NaN,
  buffered: [],
  seekable: [],
  isEnded: false,
  tracks: 0,
  sizes: [],
};

export function stateOf(link: SourceLink): SourceState {
  return {
    duration: link.duration(),
    buffered: link.buffered(),
    seekable: link.seekable(),
    isEnded: link.isEnded(),
    tracks: link.tracks(),
    sizes: link.videoSizes(),
  };
}

export function sizeAt(
  sizes: Array<[number, number, number]>,
  time: number,
): { width: number; height: number } | null {
  let found = sizes[0];
  for (const point of sizes) {
    if (point[0] > time + 1e-6) break;
    found = point;
  }
  return found == null ? null : { width: found[1], height: found[2] };
}

const RANGES = Symbol("TimeRanges");
const timeRanges = slotted<Array<[number, number]>>();

function rangeAt(
  ranges: TimeRanges,
  index: number,
  method: string,
): [number, number] {
  const list = timeRanges.slot(ranges);
  const range = list[index];
  if (range == null)
    throw new DOMException(
      `Failed to execute '${method}' on 'TimeRanges': The index provided (${index}) is greater than or equal to the maximum bound (${list.length}).`,
      "IndexSizeError",
    );
  return range;
}

export class TimeRanges {
  constructor(token?: symbol, ranges: Array<[number, number]> = []) {
    if (token !== RANGES)
      throw new TypeError(
        "Failed to construct 'TimeRanges': Illegal constructor",
      );
    timeRanges.slots.set(
      this,
      ranges.map(([start, end]): [number, number] => [start, end]),
    );
  }

  get length(): number {
    return timeRanges.slot(this).length;
  }

  start(index: number): number {
    return rangeAt(this, index, "start")[0];
  }

  end(index: number): number {
    return rangeAt(this, index, "end")[1];
  }
}

idl(TimeRanges);

export function newTimeRanges(ranges: Array<[number, number]>): TimeRanges {
  return new TimeRanges(RANGES, ranges);
}

const links = new WeakMap<object, SourceLink>();
const urls = new Map<string, SourceLink>();

export function linkSource(source: object, link: SourceLink): void {
  links.set(source, link);
}

export function isLinkedSource(value: unknown): boolean {
  return typeof value === "object" && value != null && links.has(value);
}

export function linkOf(source: object): SourceLink | null {
  return links.get(source) ?? null;
}

const handleLinks = new WeakMap<object, SourceLink>();

export function linkHandle(handle: object, link: SourceLink): void {
  handleLinks.set(handle, link);
}

export function handleLink(value: unknown): SourceLink | null {
  return typeof value === "object" && value != null
    ? (handleLinks.get(value) ?? null)
    : null;
}

export function sourceURL(source: object, url: string): void {
  const link = links.get(source);
  if (link != null) urls.set(url, link);
}

export function forgetSourceURL(url: string): void {
  urls.delete(url);
}

export function sourceAt(url: string): SourceLink | null {
  return urls.get(url.split("#", 1)[0] ?? url) ?? null;
}
