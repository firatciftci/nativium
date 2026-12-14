import { idl } from "#web/idl";
import type { Reader } from "./wire.ts";

const TOKEN = Symbol("stats");

type Stats = Record<string, unknown>;

const entriesOf = new WeakMap<object, Map<string, Stats>>();

function mapOf(self: object): Map<string, Stats> {
  const found = entriesOf.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCStatsReport {
  constructor(token?: symbol, entries?: Map<string, Stats>) {
    if (token !== TOKEN || entries == null)
      throw new TypeError(
        "Failed to construct 'RTCStatsReport': Illegal constructor",
      );
    entriesOf.set(this, entries);
  }

  get size(): number {
    return mapOf(this).size;
  }

  entries(): MapIterator<[string, Stats]> {
    return mapOf(this).entries();
  }

  forEach(
    callback: (value: Stats, key: string, report: RTCStatsReport) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of mapOf(this))
      Reflect.apply(callback, thisArg, [value, key, this]);
  }

  get(key: unknown): Stats | undefined {
    return mapOf(this).get(String(key));
  }

  has(key: unknown): boolean {
    return mapOf(this).has(String(key));
  }

  keys(): MapIterator<string> {
    return mapOf(this).keys();
  }

  values(): MapIterator<Stats> {
    return mapOf(this).values();
  }
}

idl(RTCStatsReport);
Object.defineProperties(RTCStatsReport.prototype, {
  [Symbol.iterator]: {
    value: Reflect.get(RTCStatsReport.prototype, "entries"),
    writable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: { value: "RTCStatsReport", configurable: true },
});

function readItem(reader: Reader, tag: number): unknown {
  if (tag === 0) return reader.flag();
  if (tag === 2) return reader.string();
  return reader.number();
}

function readValue(reader: Reader): unknown {
  const tag = reader.number();
  if (tag < 3) return readItem(reader, tag);
  const count = reader.number();
  if (tag === 6) {
    const map: Record<string, unknown> = {};
    for (let index = 0; index < count; index += 1)
      map[reader.string()] = reader.number();
    return map;
  }
  const list: Array<unknown> = [];
  for (let index = 0; index < count; index += 1)
    list.push(readItem(reader, tag - 3));
  return list;
}

export function emptyStats(): RTCStatsReport {
  return new RTCStatsReport(TOKEN, new Map());
}

export function readStats(reader: Reader): RTCStatsReport {
  const entries = new Map<string, Stats>();
  const count = reader.number();
  for (let index = 0; index < count; index += 1) {
    const type = reader.string();
    const id = reader.string();
    const stats: Stats = { id, timestamp: reader.number(), type };
    const members = reader.number();
    for (let member = 0; member < members; member += 1) {
      const name = reader.string();
      stats[name] = readValue(reader);
    }
    entries.set(id, stats);
  }
  return new RTCStatsReport(TOKEN, entries);
}
