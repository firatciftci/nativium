import type { SNNode } from "#renderer";
import { SNShadowRoot } from "#renderer";
import { idl, slotted } from "#web/idl";
import type { TreeNode } from "./selection.ts";
import { AbstractRange, boundsOf } from "./abstract-range.ts";
import { Range } from "./selection.ts";

type HighlightType = "highlight" | "spelling-error" | "grammar-error";

type HighlightResult = { highlight: Highlight; ranges: Array<AbstractRange> };

const TYPES = new Set<string>(["highlight", "spelling-error", "grammar-error"]);
const REGISTRY = Symbol("registry");

const highlights = slotted<{
  ranges: Set<AbstractRange>;
  priority: number;
  type: HighlightType;
}>();
const registries = slotted<{ entries: Map<string, Highlight> }>();
function rangeOf(value: unknown, prefix: string): AbstractRange {
  if (!(value instanceof AbstractRange))
    throw new TypeError(`${prefix}parameter 1 is not of type 'AbstractRange'.`);
  return value;
}

function required(
  method: string,
  type: string,
  count: number,
  args: Array<unknown>,
): void {
  if (args.length < count)
    throw new TypeError(
      `Failed to execute '${method}' on '${type}': ${count} argument${count === 1 ? "" : "s"} required, but only ${args.length} present.`,
    );
}

function toLong(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const integer = Math.trunc(number) % 2 ** 32;
  const unsigned = integer < 0 ? integer + 2 ** 32 : integer;
  return unsigned >= 2 ** 31 ? unsigned - 2 ** 32 : unsigned;
}

export class Highlight {
  declare keys: () => SetIterator<AbstractRange>;
  declare [Symbol.iterator]: () => SetIterator<AbstractRange>;

  constructor(...initial: Array<unknown>) {
    const ranges = new Set<AbstractRange>();
    for (const value of initial)
      ranges.add(rangeOf(value, "Failed to construct 'Highlight': "));
    highlights.slots.set(this, { ranges, priority: 0, type: "highlight" });
  }

  get priority(): number {
    return highlights.slot(this).priority;
  }

  set priority(value: number) {
    highlights.slot(this).priority = toLong(value);
  }

  get type(): HighlightType {
    return highlights.slot(this).type;
  }

  set type(value: HighlightType) {
    const slot = highlights.slot(this);
    const text = value;
    if (!TYPES.has(text)) return;
    slot.type = text;
  }

  get size(): number {
    return highlights.slot(this).ranges.size;
  }

  entries(): SetIterator<[AbstractRange, AbstractRange]> {
    return highlights.slot(this).ranges.entries();
  }

  forEach(
    callback: (
      value: AbstractRange,
      key: AbstractRange,
      set: Highlight,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const range of highlights.slot(this).ranges)
      Reflect.apply(callback, thisArg, [range, range, this]);
  }

  has(value: unknown): boolean {
    return highlights.slot(this).ranges.has(value as AbstractRange);
  }

  values(): SetIterator<AbstractRange> {
    return highlights.slot(this).ranges.values();
  }

  add(...args: Array<unknown>): this {
    const { ranges } = highlights.slot(this);
    required("add", "Highlight", 1, args);
    ranges.add(rangeOf(args[0], "Failed to execute 'add' on 'Highlight': "));
    return this;
  }

  delete(value: unknown): boolean {
    const isDeleted = highlights
      .slot(this)
      .ranges.delete(value as AbstractRange);
    return isDeleted;
  }

  clear(): void {
    highlights.slot(this).ranges.clear();
  }
}

function highlightOf(value: unknown): Highlight {
  if (!(value instanceof Highlight))
    throw new TypeError(
      "Failed to execute 'set' on 'HighlightRegistry': parameter 2 is not of type 'Highlight'.",
    );
  return value;
}

function finite(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      "Failed to execute 'highlightsFromPoint' on 'HighlightRegistry': The provided float value is non-finite.",
    );
  return number;
}

function shadowRootsOf(options: unknown): Array<object> {
  if (options == null) return [];
  if (typeof options !== "object" && typeof options !== "function")
    throw new TypeError(
      "Failed to execute 'highlightsFromPoint' on 'HighlightRegistry': The provided value is not of type 'HighlightsFromPointOptions'.",
    );
  const value: unknown = Reflect.get(options, "shadowRoots");
  if (value === undefined) return [];
  const roots: Array<object> = [];
  for (const root of value as Iterable<unknown>) {
    if (!(root instanceof SNShadowRoot))
      throw new TypeError(
        "Failed to execute 'highlightsFromPoint' on 'HighlightRegistry': Failed to read the 'shadowRoots' property from 'HighlightsFromPointOptions': Failed to convert value to 'ShadowRoot'.",
      );
    roots.push(root);
  }
  return roots;
}

function isVisible(range: AbstractRange, roots: Array<object>): boolean {
  const start = boundsOf(range).startContainer as SNNode | null;
  const root = start?.getRootNode();
  return !(root instanceof SNShadowRoot) || roots.includes(root);
}

function isAtPoint(range: AbstractRange, x: number, y: number): boolean {
  const { startContainer, startOffset, endContainer, endOffset } =
    boundsOf(range);
  if (startContainer == null || endContainer == null) return false;
  const live = new Range();
  try {
    live.setStart(startContainer as TreeNode, startOffset);
    live.setEnd(endContainer as TreeNode, endOffset);
  } catch {
    return false;
  }
  for (const rect of live.getClientRects())
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom)
      return true;
  return false;
}

export class HighlightRegistry {
  declare keys: () => MapIterator<string>;
  declare [Symbol.iterator]: () => MapIterator<[string, Highlight]>;

  constructor(token?: symbol) {
    if (token !== REGISTRY)
      throw new TypeError(
        "Failed to construct 'HighlightRegistry': Illegal constructor",
      );
    registries.slots.set(this, { entries: new Map() });
  }

  get size(): number {
    return registries.slot(this).entries.size;
  }

  entries(): MapIterator<[string, Highlight]> {
    return registries.slot(this).entries.entries();
  }

  forEach(
    callback: (value: Highlight, key: string, map: HighlightRegistry) => void,
    thisArg?: unknown,
  ): void {
    for (const [name, highlight] of registries.slot(this).entries)
      Reflect.apply(callback, thisArg, [highlight, name, this]);
  }

  get(...args: Array<unknown>): Highlight | undefined {
    const { entries } = registries.slot(this);
    required("get", "HighlightRegistry", 1, args);
    return entries.get(String(args[0]));
  }

  has(...args: Array<unknown>): boolean {
    const { entries } = registries.slot(this);
    required("has", "HighlightRegistry", 1, args);
    return entries.has(String(args[0]));
  }

  values(): MapIterator<Highlight> {
    return registries.slot(this).entries.values();
  }

  set(...args: Array<unknown>): this {
    const { entries } = registries.slot(this);
    required("set", "HighlightRegistry", 2, args);
    entries.set(String(args[0]), highlightOf(args[1]));
    return this;
  }

  delete(...args: Array<unknown>): boolean {
    const { entries } = registries.slot(this);
    required("delete", "HighlightRegistry", 1, args);
    const isDeleted = entries.delete(String(args[0]));
    return isDeleted;
  }

  clear(): void {
    registries.slot(this).entries.clear();
  }

  highlightsFromPoint(...args: Array<unknown>): Array<HighlightResult> {
    const { entries } = registries.slot(this);
    required("highlightsFromPoint", "HighlightRegistry", 2, args);
    const x = finite(args[0]);
    const y = finite(args[1]);
    const roots = shadowRootsOf(args[2]);
    const results: Array<HighlightResult & { order: number }> = [];
    let order = 0;
    for (const highlight of entries.values()) {
      order += 1;
      const ranges: Array<AbstractRange> = [];
      for (const range of highlights.slot(highlight).ranges)
        if (isVisible(range, roots) && isAtPoint(range, x, y))
          ranges.push(range);
      if (ranges.length > 0) results.push({ highlight, ranges, order });
    }
    results.sort(
      (a, b) =>
        highlights.slot(b.highlight).priority -
          highlights.slot(a.highlight).priority || b.order - a.order,
    );
    return results.map(({ highlight, ranges }) => ({ highlight, ranges }));
  }
}

export const highlightRegistry = new HighlightRegistry(REGISTRY);

idl(Highlight);
idl(HighlightRegistry);
for (const key of ["keys", Symbol.iterator])
  Object.defineProperty(Highlight.prototype, key, {
    value: Reflect.get(Highlight.prototype, "values"),
    writable: true,
    enumerable: key === "keys",
    configurable: true,
  });
Object.defineProperties(HighlightRegistry.prototype, {
  keys: {
    value: function keys(this: HighlightRegistry): MapIterator<string> {
      return registries.slot(this).entries.keys();
    },
    writable: true,
    enumerable: true,
    configurable: true,
  },
  [Symbol.iterator]: {
    value: Reflect.get(HighlightRegistry.prototype, "entries"),
    writable: true,
    enumerable: false,
    configurable: true,
  },
});

export const highlightGlobals = { Highlight, HighlightRegistry };
