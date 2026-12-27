import type {
  Entry,
  HostDataStore,
  Range,
  ReadOptions,
  SentWrite,
  StoreOp,
  WriteOptions,
} from "./data-store.ts";
import type { EventInit } from "./events.ts";
import {
  decodeEntries,
  encodeWrite,
  frame,
  isNewerFormat,
  splitEntries,
} from "./data-store.ts";
import {
  domString,
  Event,
  family,
  missingArguments,
  nullableString,
  QuotaExceededError,
  reinitialized,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import Host from "./storage.native.ts";

export type StorageBackend = {
  load: () => string;
  set: (key: string, value: string | null) => void;
  clear: () => void;
  version?: () => number;
};

export const storageHooks: {
  changed: (
    storage: Storage,
    key: string | null,
    oldValue: string | null,
    newValue: string | null,
  ) => void;
} = { changed: () => {} };

const QUOTA = 5_000_000;

const STORAGE = Symbol("Storage");
type Slot = {
  items: Map<string, string> | null;
  backend: StorageBackend | null;
  size: number;
  version: number | null;
};

const storages = slotted<Slot>();
const builtIns = new Set<PropertyKey>();

function versionOf(slot: Slot): number | null {
  return slot.backend?.version?.() ?? null;
}

const QUOTED = '\0"';

function toStored(text: string): string {
  return text.isWellFormed() && !text.startsWith(QUOTED)
    ? text
    : `\0${JSON.stringify(text)}`;
}

function fromStored(text: string): string {
  return text.startsWith(QUOTED) ? (JSON.parse(text.slice(1)) as string) : text;
}

function itemsOf(slot: Slot): Map<string, string> {
  const version = versionOf(slot);
  if (slot.items != null && version === slot.version) return slot.items;
  const text = slot.backend?.load() ?? "";
  const stored = JSON.parse(text === "" ? "{}" : text) as Record<
    string,
    unknown
  >;
  const items = new Map<string, string>();
  slot.items = items;
  slot.size = 0;
  slot.version = version;
  for (const [storedKey, storedValue] of Object.entries(stored)) {
    if (typeof storedValue !== "string") continue;
    const key = fromStored(storedKey);
    const value = fromStored(storedValue);
    items.set(key, value);
    slot.size += key.length + value.length;
  }
  return items;
}

function isNamed(property: PropertyKey): property is string {
  return typeof property === "string" && !builtIns.has(property);
}

export class Storage {
  [name: string]: unknown;

  constructor(
    token?: symbol,
    backend: StorageBackend | null = null,
    shared: Slot | null = null,
  ) {
    if (token !== STORAGE)
      throw new TypeError("Failed to construct 'Storage': Illegal constructor");
    const slot = shared ?? { items: null, backend, size: 0, version: null };
    const storage = new Proxy(this, {
      get(target, property, receiver) {
        if (!isNamed(property))
          return Reflect.get(target, property, receiver) as unknown;
        return itemsOf(slot).get(property);
      },
      set(target, property, value: unknown, receiver) {
        if (!isNamed(property))
          return Reflect.set(target, property, value, receiver);
        storage.setItem(property, String(value));
        return true;
      },
      deleteProperty(target, property) {
        if (isNamed(property)) storage.removeItem(property);
        return true;
      },
      has(target, property) {
        if (!isNamed(property)) return Reflect.has(target, property);
        return itemsOf(slot).has(property);
      },
      ownKeys() {
        return [...itemsOf(slot).keys()];
      },
      getOwnPropertyDescriptor(target, property) {
        if (!isNamed(property)) return;
        const value = itemsOf(slot).get(property);
        return value == null
          ? undefined
          : { value, writable: true, enumerable: true, configurable: true };
      },
    });
    storages.slots.set(storage, slot);
    return storage;
  }

  get length(): number {
    return itemsOf(storages.slot(this)).size;
  }

  key(index: number): string | null {
    let at = 0;
    const items = itemsOf(storages.slot(this));
    for (const key of items.keys()) {
      if (at === Math.trunc(index)) return key;
      at++;
    }
    return null;
  }

  getItem(key: string): string | null {
    return itemsOf(storages.slot(this)).get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    const slot = storages.slot(this);
    const items = itemsOf(slot);
    const name = key;
    const text = value;
    const previous = items.get(name);
    if (previous === text) return;
    const size =
      slot.size -
      (previous == null ? 0 : name.length + previous.length) +
      name.length +
      text.length;
    if (size > QUOTA)
      throw new QuotaExceededError(
        `Failed to execute 'setItem' on 'Storage': Setting the value of '${name}' exceeded the quota.`,
      );
    slot.size = size;
    items.set(name, text);
    slot.backend?.set(toStored(name), toStored(text));
    slot.version = versionOf(slot);
    storageHooks.changed(this, name, previous ?? null, text);
  }

  removeItem(key: string): void {
    const slot = storages.slot(this);
    const items = itemsOf(slot);
    const name = key;
    const previous = items.get(name);
    if (previous == null) return;
    slot.size -= name.length + previous.length;
    items.delete(name);
    slot.backend?.set(toStored(name), null);
    slot.version = versionOf(slot);
    storageHooks.changed(this, name, previous, null);
  }

  clear(): void {
    const slot = storages.slot(this);
    const items = itemsOf(slot);
    if (items.size === 0) return;
    items.clear();
    slot.size = 0;
    slot.backend?.clear();
    slot.version = versionOf(slot);
    storageHooks.changed(this, null, null, null);
  }
}

idl(Storage);

for (
  let prototype: object | null = Storage.prototype;
  prototype != null;
  prototype = Reflect.getPrototypeOf(prototype)
)
  for (const name of Reflect.ownKeys(prototype)) builtIns.add(name);

type StorageEventInit = EventInit & {
  key?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  url?: string;
  storageArea?: Storage | null;
};

type StorageEventData = {
  storageKey: string | null;
  oldValue: string | null;
  newValue: string | null;
  url: string;
  storageArea: Storage | null;
};

const storageEvents = family<StorageEventData>("storageArea");

function storageArea(value: unknown, failure: string): Storage | null {
  if (value == null) return null;
  if (value instanceof Storage) return value;
  throw new TypeError(failure);
}

export class StorageEvent extends Event {
  constructor(type: string, init: StorageEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("StorageEvent", 1, 0);
    const area = storageArea(
      init.storageArea,
      "Failed to construct 'StorageEvent': Failed to read the 'storageArea' property from 'StorageEventInit': Failed to convert value to 'Storage'.",
    );
    super(type, init);
    storageEvents.init(this, {
      storageKey: nullableString(init.key),
      oldValue: nullableString(init.oldValue),
      newValue: nullableString(init.newValue),
      url: domString(init.url),
      storageArea: area,
    });
  }

  get key(): string | null {
    return storageEvents.of(this).storageKey;
  }

  get oldValue(): string | null {
    return storageEvents.of(this).oldValue;
  }

  get newValue(): string | null {
    return storageEvents.of(this).newValue;
  }

  get url(): string {
    return storageEvents.of(this).url;
  }

  get storageArea(): Storage | null {
    return storageEvents.of(this).storageArea;
  }

  initStorageEvent(...args: Array<unknown>): void {
    const slot = reinitialized(
      this,
      (event) => {
        const found = storageEvents.of(event);
        storageArea(
          args[7],
          "Failed to execute 'initStorageEvent' on 'StorageEvent': parameter 8 is not of type 'Storage'.",
        );
        return found;
      },
      "StorageEvent",
      "initStorageEvent",
      args,
    );
    if (slot == null) return;
    slot.storageKey = nullableString(args[3]);
    slot.oldValue = nullableString(args[4]);
    slot.newValue = nullableString(args[5]);
    slot.url = domString(args[6]);
    slot.storageArea = (args[7] ?? null) as Storage | null;
  }
}

idl(StorageEvent);

export function createStorage(backend: StorageBackend | null): Storage {
  return new Storage(STORAGE, backend);
}

export function readableStorage(storage: Storage): Storage {
  try {
    itemsOf(storages.slot(storage));
  } catch (error) {
    if (isNewerFormat(error)) throw error;
  }
  return storage;
}

const documentStorages = new WeakMap<object, Map<Slot, Storage>>();
const owners = new WeakMap<Storage, object>();

export function documentStorage(owner: object, area: Storage): Storage {
  const slot = storages.slot(area);
  const found = documentStorages.get(owner) ?? new Map<Slot, Storage>();
  documentStorages.set(owner, found);
  const existing = found.get(slot);
  if (existing != null) return existing;
  const storage = new Storage(STORAGE, null, slot);
  owners.set(storage, owner);
  found.set(slot, storage);
  return storage;
}

export function storageOwner(storage: Storage): object | null {
  return owners.get(storage) ?? null;
}

export function isSameArea(storage: Storage, other: Storage): boolean {
  return storages.slot(storage) === storages.slot(other);
}

export function sessionBackend(origin: string): StorageBackend | null {
  if (!Host.supported) return null;
  return {
    load: () => JSON.stringify(Host.session(origin)),
    set: (key, value) => {
      Host.setSession(origin, key, value);
    },
    clear: () => {
      Host.clearSession(origin);
    },
    version: () => Host.sessionVersion(origin),
  };
}

function wire(
  ranges: Array<Range>,
  options?: ReadOptions,
): [ArrayBuffer, number | null, boolean] {
  return [
    frame(ranges.flat()).buffer,
    options?.limit ?? null,
    options?.isReverse === true,
  ];
}

function parsed(reply: ArrayBuffer): Array<Array<Entry>> {
  return splitEntries(decodeEntries(new Uint8Array(reply)));
}

export function hostDataStore(origin: string): HostDataStore | null {
  if (!Host.supported) return null;
  const readRanges = async (
    ranges: Array<Range>,
    options?: ReadOptions,
  ): Promise<Array<Array<Entry>>> =>
    parsed(await Host.read(origin, ...wire(ranges, options)));
  const send = (ops: Array<StoreOp>, options?: WriteOptions): SentWrite => {
    const id = Host.write(
      origin,
      encodeWrite(ops).buffer,
      options?.isStrict === true,
    );
    return {
      done: async () => Host.written(id),
      doneNow: () => {
        Host.writtenNow(id);
      },
    };
  };
  return {
    send,
    readRanges,
    readRangesNow: (ranges, options) =>
      parsed(Host.readNow(origin, ...wire(ranges, options))),
    read: async (lower, upper, options) => {
      const [entries] = await readRanges([[lower, upper]], options);
      return entries ?? [];
    },
    write: async (ops, options) => {
      if (ops.length > 0) await send(ops, options).done();
    },
    estimate: () => Host.estimate(origin),
  };
}
