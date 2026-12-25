import type { EntryRecord } from "#web/performance";
import { held } from "#web/callback-realms";
import { DOMException, missingArguments, report } from "#web/events";
import { idl, slotted } from "#web/idl";
import { bufferOf, clock, timeline } from "#web/performance";
import type { PerformanceEntry } from "./entries.ts";
import { dictionary, entryOf, finite } from "./entries.ts";

type ObserverSlot = {
  callback: (...args: Array<unknown>) => unknown;
  mode: "multiple" | "single" | null;
  types: Set<string>;
  threshold: number;
  buffer: Array<EntryRecord>;
  needsDropped: boolean;
};

const WINDOW_TYPES = [
  "element",
  "event",
  "first-input",
  "interaction-contentful-paint",
  "largest-contentful-paint",
  "layout-shift",
  "long-animation-frame",
  "longtask",
  "mark",
  "measure",
  "navigation",
  "paint",
  "resource",
  "soft-navigation",
  "visibility-state",
];
const WORKER_TYPES = ["mark", "measure", "resource"];
const OBSERVE = "Failed to execute 'observe' on 'PerformanceObserver': ";

const observers = slotted<ObserverSlot>();
const lists = slotted<Array<EntryRecord>>();
const registered = new Set<PerformanceObserver>();
const active = new Set<PerformanceObserver>();
const delivery = {
  isScheduled: false,
  supported: null as ReadonlyArray<string> | null,
};

function supported(): ReadonlyArray<string> {
  delivery.supported ??= Object.freeze(
    clock.isWindow ? WINDOW_TYPES : WORKER_TYPES,
  );
  return delivery.supported;
}

function sorted(records: Array<EntryRecord>): Array<EntryRecord> {
  return records.toSorted((a, b) => a.startTime - b.startTime);
}

function filtered(
  records: Array<EntryRecord>,
  name: string | null,
  type: string | null,
): Array<PerformanceEntry> {
  const found: Array<PerformanceEntry> = [];
  for (const record of records)
    if (
      (name == null || record.name === name) &&
      (type == null || record.entryType === type)
    )
      found.push(entryOf(record));
  return found;
}

function deliver(): void {
  delivery.isScheduled = false;
  const ready = [...active];
  active.clear();
  for (const observer of ready) {
    const slot = observers.slot(observer);
    if (slot.buffer.length === 0) continue;
    const records = slot.buffer;
    slot.buffer = [];
    const options: { droppedEntriesCount?: number } = {};
    if (slot.needsDropped) {
      let dropped = 0;
      for (const type of slot.types) dropped += timeline.dropped.get(type) ?? 0;
      options.droppedEntriesCount = dropped;
    }
    slot.needsDropped = false;
    const list = Object.create(
      PerformanceObserverEntryList.prototype,
    ) as PerformanceObserverEntryList;
    lists.slots.set(list, sorted(records));
    try {
      Reflect.apply(slot.callback, observer, [list, observer, options]);
    } catch (error) {
      report(error);
    }
  }
}

function activate(observer: PerformanceObserver): void {
  if (!delivery.isScheduled) {
    delivery.isScheduled = true;
    setTimeout(deliver, 0);
  }
  active.add(observer);
}

export function notify(record: EntryRecord): void {
  for (const observer of registered) {
    const slot = observers.slot(observer);
    if (
      !slot.types.has(record.entryType) ||
      (record.entryType === "event" && record.duration < slot.threshold)
    )
      continue;
    slot.buffer.push(record);
    activate(observer);
  }
}

function sequence(value: unknown, context: string): Array<string> {
  if (
    typeof value !== "object" ||
    value == null ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${context}The provided value cannot be converted to a sequence.`,
    );
  return Array.from(value as Iterable<unknown>, String);
}

function readInit(value: unknown): {
  isBuffered: boolean;
  durationThreshold: number | undefined;
  entryTypes: Array<string> | undefined;
  type: string | undefined;
} {
  const init = dictionary(value, OBSERVE, "PerformanceObserverInit") ?? {};
  const read = (key: string): unknown => Reflect.get(init, key);
  const member = (key: string): string =>
    `${OBSERVE}Failed to read the '${key}' property from 'PerformanceObserverInit': `;
  const isBuffered = Boolean(read("buffered"));
  const threshold = read("durationThreshold");
  const entryTypes = read("entryTypes");
  const type = read("type");
  return {
    isBuffered,
    durationThreshold:
      threshold === undefined
        ? undefined
        : finite(threshold, member("durationThreshold")),
    entryTypes:
      entryTypes === undefined
        ? undefined
        : sequence(entryTypes, member("entryTypes")),
    type: type === undefined ? undefined : String(type),
  };
}

function shouldObserveTypes(
  slot: ObserverSlot,
  entryTypes: Array<string>,
  type: string | undefined,
): boolean {
  if (type !== undefined)
    throw new TypeError(
      `${OBSERVE}An observe() call must not include both entryTypes and type arguments.`,
    );
  if (slot.mode === "single")
    throw new DOMException(
      `${OBSERVE}This PerformanceObserver has performed observe({type:...}, therefore it cannot perform observe({entryTypes:...})`,
      "InvalidModificationError",
    );
  slot.mode = "multiple";
  const types = entryTypes.filter((name) => supported().includes(name));
  if (types.length === 0) return false;
  slot.types = new Set(types);
  return true;
}

function shouldObserveType(
  slot: ObserverSlot,
  type: string | undefined,
  isBuffered: boolean,
  threshold: number | undefined,
): boolean {
  if (type === undefined)
    throw new TypeError(
      `${OBSERVE}An observe() call must include either entryTypes or type arguments.`,
    );
  if (slot.mode === "multiple")
    throw new DOMException(
      `${OBSERVE}This observer has performed observe({entryTypes:...}, therefore it cannot perform observe({type:...})`,
      "InvalidModificationError",
    );
  slot.mode = "single";
  if (!supported().includes(type)) return false;
  if (isBuffered) slot.buffer = sorted([...slot.buffer, ...bufferOf(type)]);
  if (type === "event" && threshold !== undefined)
    slot.threshold = Math.max(16, threshold);
  slot.types.add(type);
  return true;
}

export class PerformanceObserver {
  static get supportedEntryTypes(): ReadonlyArray<string> {
    return supported();
  }

  constructor(...args: Array<unknown>) {
    if (args.length === 0) throw missingArguments("PerformanceObserver", 1, 0);
    const [callback] = args;
    if (typeof callback !== "function")
      throw new TypeError(
        "Failed to construct 'PerformanceObserver': parameter 1 is not of type 'Function'.",
      );
    observers.slots.set(this, {
      callback: held(callback as (...args: Array<unknown>) => unknown),
      mode: null,
      types: new Set(),
      threshold: 104,
      buffer: [],
      needsDropped: false,
    });
  }

  observe(...args: Array<unknown>): void {
    const slot = observers.slot(this);
    const { isBuffered, durationThreshold, entryTypes, type } = readInit(
      args[0],
    );
    if (entryTypes === undefined) {
      if (!shouldObserveType(slot, type, isBuffered, durationThreshold)) return;
    } else if (!shouldObserveTypes(slot, entryTypes, type)) return;
    slot.needsDropped = true;
    registered.add(this);
    if (isBuffered && slot.mode === "single") activate(this);
  }

  disconnect(): void {
    const slot = observers.slot(this);
    slot.buffer = [];
    slot.types = new Set();
    registered.delete(this);
  }

  takeRecords(): Array<PerformanceEntry> {
    const slot = observers.slot(this);
    const records = slot.buffer;
    slot.buffer = [];
    return records.map((record) => entryOf(record));
  }
}

export class PerformanceObserverEntryList {
  getEntries(): Array<PerformanceEntry> {
    return filtered(lists.slot(this), null, null);
  }

  getEntriesByType(...args: Array<unknown>): Array<PerformanceEntry> {
    lists.slot(this);
    if (args.length === 0)
      throw missingArguments(
        "PerformanceObserverEntryList",
        1,
        0,
        "getEntriesByType",
      );
    return filtered(lists.slot(this), null, String(args[0]));
  }

  getEntriesByName(...args: Array<unknown>): Array<PerformanceEntry> {
    lists.slot(this);
    if (args.length === 0)
      throw missingArguments(
        "PerformanceObserverEntryList",
        1,
        0,
        "getEntriesByName",
      );
    return filtered(
      lists.slot(this),
      String(args[0]),
      args[1] === undefined ? null : String(args[1]),
    );
  }
}

idl(PerformanceObserver);
idl(PerformanceObserverEntryList);
for (const name of ["getEntriesByType", "getEntriesByName"])
  Object.defineProperty(
    Reflect.get(PerformanceObserverEntryList.prototype, name),
    "length",
    { value: 1 },
  );
