import type { SNNode } from "#renderer";
import { parentOf } from "#renderer";
import { held } from "#web/callback-realms";
import { report } from "#web/events";
import { idl, slotted } from "#web/idl";

type Options = {
  childList: boolean;
  attributes: boolean;
  characterData: boolean;
  subtree: boolean;
  attributeOldValue: boolean;
  characterDataOldValue: boolean;
  attributeFilter: Array<string> | null;
};

type Registration = {
  observer: MutationObserver;
  options: Options;
  source: Registration | null;
};

type Init = {
  childList?: unknown;
  attributes?: unknown;
  characterData?: unknown;
  subtree?: unknown;
  attributeOldValue?: unknown;
  characterDataOldValue?: unknown;
  attributeFilter?: Iterable<unknown>;
};

type Callback = (
  records: Array<MutationRecord>,
  observer: MutationObserver,
) => void;

const registrations = new WeakMap<object, Array<Registration>>();
const pending = new Set<MutationObserver>();
const state = { count: 0, isQueued: false, sequence: 0 };

function failure(message: string): TypeError {
  return new TypeError(
    `Failed to execute 'observe' on 'MutationObserver': ${message}`,
  );
}

function normalize(init: Init): Options {
  const attributeFilter =
    init.attributeFilter == null
      ? null
      : Array.from(init.attributeFilter, String);
  const isAttributes =
    init.attributes === undefined
      ? init.attributeOldValue !== undefined || attributeFilter != null
      : Boolean(init.attributes);
  const isCharacterData =
    init.characterData === undefined
      ? init.characterDataOldValue !== undefined
      : Boolean(init.characterData);
  const options: Options = {
    childList: Boolean(init.childList),
    attributes: isAttributes,
    characterData: isCharacterData,
    subtree: Boolean(init.subtree),
    attributeOldValue: Boolean(init.attributeOldValue),
    characterDataOldValue: Boolean(init.characterDataOldValue),
    attributeFilter,
  };
  if (options.attributeOldValue && !options.attributes)
    throw failure(
      "The options object may only set 'attributeOldValue' to true when 'attributes' is true or not present.",
    );
  if (attributeFilter != null && !options.attributes)
    throw failure(
      "The options object may only set 'attributeFilter' when 'attributes' is true or not present.",
    );
  if (options.characterDataOldValue && !options.characterData)
    throw failure(
      "The options object may only set 'characterDataOldValue' to true when 'characterData' is true or not present.",
    );
  if (!options.childList && !options.attributes && !options.characterData)
    throw failure(
      "The options object must set at least one of 'attributes', 'characterData', or 'childList' to true.",
    );
  return options;
}

function listOf(node: object): Array<Registration> {
  let list = registrations.get(node);
  if (list == null) {
    list = [];
    registrations.set(node, list);
  }
  return list;
}

function unregister(
  node: object,
  isRemoved: (registration: Registration) => boolean,
): void {
  const list = registrations.get(node);
  if (list == null) return;
  const kept = list.filter((registration) => !isRemoved(registration));
  state.count -= list.length - kept.length;
  registrations.set(node, kept);
}

type RecordFields = {
  addedNodes?: Array<object>;
  removedNodes?: Array<object>;
  previousSibling?: object | null;
  nextSibling?: object | null;
  attributeName?: string | null;
  oldValue?: string | null;
};

const records = slotted<
  Required<RecordFields> & { type: string; target: object }
>();
const RECORD = Symbol("MutationRecord");

export class MutationRecord {
  constructor(
    type: string,
    target: object,
    fields: RecordFields,
    token?: symbol,
  ) {
    if (token !== RECORD) throw new TypeError("Illegal constructor");
    records.slots.set(this, {
      type,
      target,
      addedNodes: fields.addedNodes ?? [],
      removedNodes: fields.removedNodes ?? [],
      previousSibling: fields.previousSibling ?? null,
      nextSibling: fields.nextSibling ?? null,
      attributeName: fields.attributeName ?? null,
      oldValue: fields.oldValue ?? null,
    });
  }

  get type(): string {
    return records.slot(this).type;
  }

  get target(): object {
    return records.slot(this).target;
  }

  get addedNodes(): Array<object> {
    return records.slot(this).addedNodes;
  }

  get removedNodes(): Array<object> {
    return records.slot(this).removedNodes;
  }

  get previousSibling(): object | null {
    return records.slot(this).previousSibling;
  }

  get nextSibling(): object | null {
    return records.slot(this).nextSibling;
  }

  get attributeName(): string | null {
    return records.slot(this).attributeName;
  }

  get attributeNamespace(): string | null {
    records.slot(this);
    return null;
  }

  get oldValue(): string | null {
    return records.slot(this).oldValue;
  }
}

type ObserverSlot = {
  callback: Callback;
  records: Array<MutationRecord>;
  nodes: Set<WeakRef<object>>;
  sequence: number;
};

const observers = slotted<ObserverSlot>();

function* observed(slot: ObserverSlot): Generator<object> {
  for (const reference of slot.nodes) {
    const node = reference.deref();
    if (node == null) slot.nodes.delete(reference);
    else yield node;
  }
}

function takeRecords(slot: ObserverSlot): Array<MutationRecord> {
  const taken = slot.records;
  slot.records = [];
  return taken;
}

function watch(
  observer: MutationObserver,
  node: object,
  source: Registration,
): void {
  listOf(node).push({ observer, options: source.options, source });
  state.count += 1;
  observers.slot(observer).nodes.add(new WeakRef(node));
}

function notify(): void {
  state.isQueued = false;
  const queued = [...pending].toSorted(
    (a, b) => observers.slot(a).sequence - observers.slot(b).sequence,
  );
  pending.clear();
  for (const observer of queued) {
    const slot = observers.slot(observer);
    const taken = takeRecords(slot);
    for (const node of observed(slot))
      unregister(
        node,
        (registration) =>
          registration.observer === observer && registration.source != null,
      );
    if (taken.length === 0) continue;
    try {
      Reflect.apply(slot.callback, observer, [taken, observer]);
    } catch (error) {
      report(error);
    }
  }
}

export class MutationObserver {
  constructor(...args: [Callback] | []) {
    const [callback] = args;
    if (args.length === 0)
      throw new TypeError(
        "Failed to construct 'MutationObserver': 1 argument required, but only 0 present.",
      );
    if (typeof callback !== "function")
      throw new TypeError(
        "Failed to construct 'MutationObserver': parameter 1 is not of type 'Function'.",
      );
    state.sequence += 1;
    observers.slots.set(this, {
      callback: held(callback),
      records: [],
      nodes: new Set(),
      sequence: state.sequence,
    });
  }

  observe(target: object, init: Init = {}): void {
    if (
      typeof target !== "object" ||
      typeof Reflect.get(target, "nodeType") !== "number"
    )
      throw failure("parameter 1 is not of type 'Node'.");
    const slot = observers.slot(this);
    const options = normalize(init);
    const list = listOf(target);
    const existing = list.find(
      (registration) =>
        registration.observer === this && registration.source == null,
    );
    if (existing == null) {
      list.push({ observer: this, options, source: null });
      state.count += 1;
      slot.nodes.add(new WeakRef(target));
      return;
    }
    for (const node of observed(slot))
      unregister(node, (registration) => registration.source === existing);
    existing.options = options;
  }

  disconnect(): void {
    const slot = observers.slot(this);
    for (const node of observed(slot))
      unregister(node, (registration) => registration.observer === this);
    slot.nodes.clear();
    slot.records = [];
  }

  takeRecords(): Array<MutationRecord> {
    return takeRecords(observers.slot(this));
  }
}

idl(MutationRecord);
idl(MutationObserver);

function isInterested(
  options: Options,
  type: string,
  name: string | null,
  isTarget: boolean,
): boolean {
  if (!isTarget && !options.subtree) return false;
  switch (type) {
    case "attributes": {
      return (
        options.attributes &&
        (options.attributeFilter == null ||
          (name != null && options.attributeFilter.includes(name)))
      );
    }
    case "characterData": {
      return options.characterData;
    }
    default: {
      return options.childList;
    }
  }
}

function* inclusiveAncestors(node: object): Generator<object> {
  let current: object | null = node;
  while (current != null) {
    yield current;
    current = parentOf(current as SNNode);
  }
}

function isOldValueWanted(options: Options, type: string): boolean {
  return (
    (type === "attributes" && options.attributeOldValue) ||
    (type === "characterData" && options.characterDataOldValue)
  );
}

function queue(
  type: "attributes" | "characterData" | "childList",
  target: object,
  fields: RecordFields,
): void {
  const interested = new Map<MutationObserver, string | null>();
  const name = fields.attributeName ?? null;
  for (const node of inclusiveAncestors(target)) {
    const list = registrations.get(node) ?? [];
    for (const { observer, options } of list) {
      if (!isInterested(options, type, name, node === target)) continue;
      if (isOldValueWanted(options, type))
        interested.set(observer, fields.oldValue ?? null);
      else if (!interested.has(observer)) interested.set(observer, null);
    }
  }
  for (const [observer, oldValue] of interested) {
    observers
      .slot(observer)
      .records.push(
        new MutationRecord(type, target, { ...fields, oldValue }, RECORD),
      );
    pending.add(observer);
  }
  if (interested.size === 0 || state.isQueued) return;
  state.isQueued = true;
  queueMicrotask(notify);
}

export function queueAttribute(
  target: object,
  name: string,
  oldValue: string | null,
): void {
  if (state.count > 0)
    queue("attributes", target, { attributeName: name, oldValue });
}

export function queueCharacterData(target: object, oldValue: string): void {
  if (state.count > 0) queue("characterData", target, { oldValue });
}

export function queueChildList(
  target: object,
  addedNodes: Array<object>,
  removedNodes: Array<object>,
  previousSibling: object | null,
  nextSibling: object | null,
): void {
  if (state.count === 0) return;
  if (addedNodes.length === 0 && removedNodes.length === 0) return;
  queue("childList", target, {
    addedNodes,
    removedNodes,
    previousSibling,
    nextSibling,
  });
}

export function keepObserving(node: object, parent: object): void {
  if (state.count === 0) return;
  for (const ancestor of inclusiveAncestors(parent)) {
    const list = registrations.get(ancestor) ?? [];
    for (const registration of list) {
      if (registration.options.subtree)
        watch(registration.observer, node, registration);
    }
  }
}
