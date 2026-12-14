import type {
  EntryRecord,
  EventRecord,
  MarkRecord,
  ResourceRecord,
} from "#web/performance";
import { deserialize, serializeMessage } from "#web/clone";
import { DOMException } from "#web/events";
import { idl, illegal } from "#web/idl";
import { clock, currentTime, navigationTiming } from "#web/performance";
import { activationStart } from "#web/prerender";

type Table<R> = Record<string, (record: R) => unknown>;
type Metric = { name: string; duration: number; description: string };

export const BASE_KEYS = [
  "name",
  "entryType",
  "startTime",
  "duration",
  "navigationId",
];
const RESOURCE_KEYS = [
  "initiatorType",
  "deliveryType",
  "nextHopProtocol",
  "renderBlockingStatus",
  "contentType",
  "contentEncoding",
  "workerStart",
  "workerRouterEvaluationStart",
  "workerCacheLookupStart",
  "workerMatchedRouterSource",
  "workerFinalRouterSource",
  "workerMatchedSourceType",
  "workerFinalSourceType",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "secureConnectionStart",
  "connectEnd",
  "requestStart",
  "responseStart",
  "firstInterimResponseStart",
  "finalResponseHeadersStart",
  "responseEnd",
  "transferSize",
  "encodedBodySize",
  "decodedBodySize",
  "responseStatus",
  "serverTiming",
];
const NAVIGATION_KEYS = [
  "unloadEventStart",
  "unloadEventEnd",
  "domInteractive",
  "domContentLoadedEventStart",
  "domContentLoadedEventEnd",
  "domComplete",
  "loadEventStart",
  "loadEventEnd",
  "type",
  "redirectCount",
  "activationStart",
  "criticalCHRestart",
  "notRestoredReasons",
  "confidence",
];
const EVENT_KEYS = [
  "interactionId",
  "processingStart",
  "processingEnd",
  "cancelable",
];
export const PAINT_KEYS = ["paintTime", "presentationTime"];

const records = new WeakMap<object, EntryRecord>();
const created = new WeakMap<EntryRecord, PerformanceEntry>();
const timings = new WeakMap<object, Array<PerformanceServerTiming>>();
const confidences = new WeakMap<object, PerformanceTimingConfidence>();
const servers = new WeakMap<object, Metric>();

export function recordOf(self: unknown): EntryRecord {
  const record =
    typeof self === "object" && self != null ? records.get(self) : undefined;
  if (record == null) throw illegal();
  return record;
}

function resourceOf(self: unknown): ResourceRecord {
  const record = recordOf(self);
  if (record.entryType !== "resource" && record.entryType !== "navigation")
    throw illegal();
  return record;
}

function navigationOf(self: unknown): ResourceRecord {
  const record = resourceOf(self);
  if (record.entryType !== "navigation") throw illegal();
  return record;
}

function eventOf(self: unknown): EventRecord {
  const record = recordOf(self);
  if (record.entryType !== "event" && record.entryType !== "first-input")
    throw illegal();
  return record;
}

function markOf(self: unknown): MarkRecord {
  const record = recordOf(self);
  if (record.entryType !== "mark" && record.entryType !== "measure")
    throw illegal();
  return record;
}

function paintOf(self: unknown): EntryRecord {
  const record = recordOf(self);
  if (record.entryType !== "paint") throw illegal();
  return record;
}

export function accessors<R>(
  type: { prototype: object },
  of: (self: unknown) => R,
  table: Table<R>,
): void {
  for (const [key, read] of Object.entries(table)) {
    const get = function (this: unknown): unknown {
      return read(of(this));
    };
    Object.defineProperty(get, "name", { value: `get ${key}` });
    Object.defineProperty(type.prototype, key, {
      get,
      enumerable: true,
      configurable: true,
    });
  }
}

type Serializable = { toJSON: () => unknown };

function isSerializable(value: unknown): value is Serializable {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, "toJSON") === "function"
  );
}

export function jsonOf(
  self: object,
  keys: Array<string>,
): Record<string, unknown> {
  const json: Record<string, unknown> = {};
  for (const key of keys) {
    const value: unknown = Reflect.get(self, key);
    if (Array.isArray(value))
      json[key] = value.map((item: unknown) =>
        isSerializable(item) ? item.toJSON() : item,
      );
    else json[key] = value;
  }
  return json;
}

class HeaderScanner {
  index = 0;
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  skip(): void {
    while (/[ \t]/.test(this.text[this.index] ?? "")) this.index += 1;
  }

  token(): string | null {
    const found = /^[!#$%&'*+\-.^\w`|~]+/.exec(
      this.text.slice(this.index),
    )?.[0];
    if (found == null) return null;
    this.index += found.length;
    return found;
  }

  quoted(): string | null {
    if (this.text[this.index] !== '"') return null;
    this.index += 1;
    let value = "";
    while (this.index < this.text.length) {
      const character = this.text[this.index] ?? "";
      this.index += 1;
      if (character === '"') return value;
      if (character === "\\") {
        value += this.text[this.index] ?? "";
        this.index += 1;
      } else value += character;
    }
    return value;
  }

  parameter(): [string, string] {
    this.skip();
    const key = (this.token() ?? "").toLowerCase();
    this.skip();
    return [key, this.value()];
  }

  value(): string {
    if (this.text[this.index] !== "=") return "";
    this.index += 1;
    this.skip();
    const value = this.quoted() ?? this.token() ?? "";
    this.skip();
    return value;
  }
}

function readMetric(scanner: HeaderScanner, name: string): Metric {
  const metric = { name, duration: 0, description: "" };
  const seen = new Set<string>();
  scanner.skip();
  while (scanner.text[scanner.index] === ";") {
    scanner.index += 1;
    const [key, value] = scanner.parameter();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    if (key === "dur") metric.duration = Number(value) || 0;
    else if (key === "desc") metric.description = value;
  }
  return metric;
}

export function parseServerTiming(header: string): Array<Metric> {
  const metrics: Array<Metric> = [];
  const scanner = new HeaderScanner(header);
  while (scanner.index < header.length) {
    scanner.skip();
    const name = scanner.token();
    if (name != null) metrics.push(readMetric(scanner, name));
    const comma = header.indexOf(",", scanner.index);
    if (comma === -1) break;
    scanner.index = comma + 1;
  }
  return metrics;
}

export class PerformanceServerTiming {
  get name(): string {
    return serverOf(this).name;
  }

  get duration(): number {
    return serverOf(this).duration;
  }

  get description(): string {
    return serverOf(this).description;
  }

  toJSON(): Record<string, unknown> {
    const { name, duration, description } = serverOf(this);
    return { name, duration, description };
  }
}

function serverOf(self: unknown): Metric {
  const found =
    typeof self === "object" && self != null ? servers.get(self) : undefined;
  if (found == null) throw illegal();
  return found;
}

export class PerformanceTimingConfidence {
  get randomizedTriggerRate(): number {
    if (!confidences.has(this)) throw illegal();
    return 0;
  }

  get value(): string {
    if (!confidences.has(this)) throw illegal();
    return "high";
  }

  toJSON(): Record<string, unknown> {
    return {
      randomizedTriggerRate: this.randomizedTriggerRate,
      value: this.value,
    };
  }
}

export class PerformanceEntry {
  constructor(record: EntryRecord) {
    records.set(this, record);
  }

  get name(): string {
    return recordOf(this).name;
  }

  get entryType(): string {
    return recordOf(this).entryType;
  }

  get startTime(): number {
    return recordOf(this).startTime;
  }

  get duration(): number {
    return recordOf(this).duration;
  }

  get navigationId(): number {
    return recordOf(this).navigationId ?? clock.navigationId;
  }

  toJSON(): Record<string, unknown> {
    const record = recordOf(this);
    return jsonOf(
      this,
      record.entryType === "paint" ? [...BASE_KEYS, ...PAINT_KEYS] : BASE_KEYS,
    );
  }
}

export const TIMING_NAMES = new Set([
  "navigationStart",
  "unloadEventStart",
  "unloadEventEnd",
  "redirectStart",
  "redirectEnd",
  "fetchStart",
  "domainLookupStart",
  "domainLookupEnd",
  "connectStart",
  "connectEnd",
  "secureConnectionStart",
  "requestStart",
  "responseStart",
  "responseEnd",
  "domLoading",
  "domInteractive",
  "domContentLoadedEventStart",
  "domContentLoadedEventEnd",
  "domComplete",
  "loadEventStart",
  "loadEventEnd",
]);

export function dictionary(
  value: unknown,
  context: string,
  type: string,
): object | null {
  if (value == null) return null;
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${context}The provided value is not of type '${type}'.`,
    );
  return value;
}

export function finite(value: unknown, context: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${context}The provided double value is non-finite.`);
  return number;
}

export function cloneDetail(value: unknown, context: string): unknown {
  if (value == null) return null;
  return deserialize(serializeMessage(value, [], context).bytes);
}

export function createMark(args: Array<unknown>, context: string): MarkRecord {
  if (args.length === 0)
    throw new TypeError(`${context}1 argument required, but only 0 present.`);
  const name = String(args[0]);
  const options = dictionary(args[1], context, "PerformanceMarkOptions");
  const detail: unknown =
    options == null ? null : Reflect.get(options, "detail");
  const start: unknown =
    options == null ? undefined : Reflect.get(options, "startTime");
  const startTime =
    start === undefined
      ? undefined
      : finite(
          start,
          `${context}Failed to read the 'startTime' property from 'PerformanceMarkOptions': `,
        );
  if (clock.isWindow && TIMING_NAMES.has(name))
    throw new DOMException(
      `${context}'${name}' is part of the PerformanceTiming interface, and cannot be used as a mark name.`,
      "SyntaxError",
    );
  if (startTime !== undefined && startTime < 0)
    throw new TypeError(
      `${context}'${name}' cannot have a negative start time.`,
    );
  return {
    entryType: "mark",
    name,
    startTime: startTime ?? currentTime(),
    duration: 0,
    detail: cloneDetail(detail, context),
  };
}

export class PerformanceMark extends PerformanceEntry {
  constructor(...args: Array<unknown>) {
    super(createMark(args, "Failed to construct 'PerformanceMark': "));
  }

  get detail(): unknown {
    return markOf(this).detail;
  }
}

export class PerformanceMeasure extends PerformanceEntry {
  get detail(): unknown {
    return markOf(this).detail;
  }
}

export class PerformanceResourceTiming extends PerformanceEntry {
  override toJSON(): Record<string, unknown> {
    resourceOf(this);
    return jsonOf(this, [...BASE_KEYS, ...RESOURCE_KEYS]);
  }
}

export class PerformanceNavigationTiming extends PerformanceResourceTiming {
  override toJSON(): Record<string, unknown> {
    navigationOf(this);
    return jsonOf(this, [...BASE_KEYS, ...RESOURCE_KEYS, ...NAVIGATION_KEYS]);
  }
}

export class PerformancePaintTiming extends PerformanceEntry {
  override toJSON(): Record<string, unknown> {
    paintOf(this);
    return jsonOf(this, [...BASE_KEYS, ...PAINT_KEYS]);
  }
}

export class PerformanceEventTiming extends PerformanceEntry {
  override toJSON(): Record<string, unknown> {
    eventOf(this);
    return jsonOf(this, [...BASE_KEYS, ...EVENT_KEYS]);
  }
}

export class VisibilityStateEntry extends PerformanceEntry {}

const allowed =
  (read: (record: ResourceRecord) => number) =>
  (record: ResourceRecord): number =>
    record.isAllowed ? read(record) : 0;

accessors(PerformanceResourceTiming, resourceOf, {
  initiatorType: (record) => record.initiatorType,
  nextHopProtocol: () => "",
  deliveryType: () => "",
  workerStart: () => 0,
  redirectStart: () => 0,
  redirectEnd: () => 0,
  fetchStart: (record) => record.startTime,
  domainLookupStart: allowed((record) => record.startTime),
  domainLookupEnd: allowed((record) => record.startTime),
  connectStart: allowed((record) => record.startTime),
  connectEnd: allowed((record) => record.startTime),
  secureConnectionStart: allowed((record) =>
    record.isSecure ? record.startTime : 0,
  ),
  requestStart: allowed((record) => record.requestStart),
  responseStart: allowed((record) => record.responseStart),
  responseEnd: (record) => record.responseEnd,
  transferSize: allowed((record) =>
    record.entryType === "navigation" ? 0 : record.size + 300,
  ),
  encodedBodySize: allowed((record) => record.size),
  decodedBodySize: allowed((record) => record.size),
  serverTiming: (record) => {
    let list = timings.get(record);
    if (list == null) {
      list = record.isAllowed
        ? parseServerTiming(record.serverTiming).map((metric) => {
            const timing = Object.create(
              PerformanceServerTiming.prototype,
            ) as PerformanceServerTiming;
            servers.set(timing, metric);
            return timing;
          })
        : [];
      Object.freeze(list);
      timings.set(record, list);
    }
    return list;
  },
  renderBlockingStatus: () => "non-blocking",
  responseStatus: (record) => (record.isExposed ? record.status : 0),
  contentType: (record) => (record.isExposed ? record.contentType : ""),
  contentEncoding: () => "",
  finalResponseHeadersStart: () => 0,
  firstInterimResponseStart: () => 0,
  workerRouterEvaluationStart: () => 0,
  workerCacheLookupStart: () => 0,
  workerMatchedSourceType: () => "",
  workerFinalSourceType: () => "",
  workerMatchedRouterSource: () => "",
  workerFinalRouterSource: () => "",
});

accessors(PerformanceNavigationTiming, navigationOf, {
  unloadEventStart: () => 0,
  unloadEventEnd: () => 0,
  domInteractive: (record) => record.duration,
  domContentLoadedEventStart: (record) => record.duration,
  domContentLoadedEventEnd: (record) => record.duration,
  domComplete: (record) => record.duration,
  loadEventStart: (record) => record.duration,
  loadEventEnd: (record) => record.duration,
  type: () => navigationTiming.type,
  redirectCount: () => 0,
  confidence: (record) => {
    let confidence = confidences.get(record);
    if (confidence == null) {
      confidence = Object.create(
        PerformanceTimingConfidence.prototype,
      ) as PerformanceTimingConfidence;
      confidences.set(confidence, confidence);
      confidences.set(record, confidence);
    }
    return confidence;
  },
  criticalCHRestart: () => 0,
  activationStart: () => activationStart(),
  notRestoredReasons: () => null,
});

accessors(PerformancePaintTiming, paintOf, {
  paintTime: (record) => record.startTime,
  presentationTime: (record) => record.startTime,
});

accessors(PerformanceEventTiming, eventOf, {
  processingStart: (record) => record.processingStart,
  processingEnd: (record) => record.processingEnd,
  cancelable: (record) => record.cancelable,
  target: (record) =>
    record.target != null && Reflect.get(record.target, "isConnected") === true
      ? record.target
      : null,
  interactionId: (record) => record.interactionId,
});

export const PROTOTYPES = new Map<string, object>([
  ["mark", PerformanceMark.prototype],
  ["measure", PerformanceMeasure.prototype],
  ["resource", PerformanceResourceTiming.prototype],
  ["navigation", PerformanceNavigationTiming.prototype],
  ["paint", PerformancePaintTiming.prototype],
  ["event", PerformanceEventTiming.prototype],
  ["first-input", PerformanceEventTiming.prototype],
  ["visibility-state", VisibilityStateEntry.prototype],
]);

export function entryOf(record: EntryRecord): PerformanceEntry {
  let entry = created.get(record);
  if (entry == null) {
    entry = Object.create(
      PROTOTYPES.get(record.entryType) ?? PerformanceEntry.prototype,
    ) as PerformanceEntry;
    records.set(entry, record);
    created.set(record, entry);
  }
  return entry;
}

for (const type of [
  PerformanceEntry,
  PerformanceMark,
  PerformanceMeasure,
  PerformanceResourceTiming,
  PerformanceNavigationTiming,
  PerformancePaintTiming,
  PerformanceEventTiming,
  VisibilityStateEntry,
  PerformanceServerTiming,
  PerformanceTimingConfidence,
])
  idl(type);
