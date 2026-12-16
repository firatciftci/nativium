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
  readonly currentTime: number;
  readonly readyState: number;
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
  videoSize: (time: number) => { width: number; height: number } | null;
};

const factory: {
  ranges: ((ranges: Array<[number, number]>) => object) | null;
} = { ranges: null };

export function setRangesFactory(
  make: (ranges: Array<[number, number]>) => object,
): void {
  factory.ranges = make;
}

export function newTimeRanges(ranges: Array<[number, number]>): TimeRanges {
  if (factory.ranges == null) throw new TypeError("Illegal invocation");
  return factory.ranges(ranges) as TimeRanges;
}

const links = new WeakMap<object, SourceLink>();
const urls = new Map<string, SourceLink>();

export function linkSource(source: object, link: SourceLink): void {
  links.set(source, link);
}

export function isLinkedSource(value: unknown): boolean {
  return typeof value === "object" && value != null && links.has(value);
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
