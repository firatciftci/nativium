import { nativeHost } from "#connection";

export type RecordStore = {
  load: () => string | null;
  save: (value: string | null) => void;
  swap: (from: string | null, to: string | null) => boolean;
  forget?: () => void;
};

const parsed: { version: number | null; records: Record<string, string> } = {
  version: null,
  records: {},
};

export function storedRecords(): Record<string, string> {
  const store = nativeHost()?.cache;
  const version = store?.version?.() ?? null;
  if (version != null && parsed.version === version) return parsed.records;
  let records: Record<string, string> = {};
  const text = store?.load() ?? "";
  try {
    records = JSON.parse(text === "" ? "{}" : text) as Record<string, string>;
  } catch {}
  Object.assign(parsed, { version, records });
  return records;
}

export function dropStoredRecords(): void {
  Object.assign(parsed, { version: null, records: {} });
}

export const RECORDS_RETRY_DELAY = 60 * 1000;
export const CLAIM_RETRY_DELAY = 5 * 1000;
const MAX_SWAPS = 100;

export function isClaimed(name: string): boolean {
  return nativeHost()?.isClaimed?.(name) ?? false;
}

export async function didRunClaimed(
  name: string,
  didRun: () => Promise<boolean>,
): Promise<boolean> {
  const host = nativeHost();
  if (host?.claim?.(name) === false) return false;
  try {
    return await didRun();
  } finally {
    host?.release?.(name);
  }
}

export function pageRecords(key: string): RecordStore {
  const kept: { value: string | null } = { value: null };
  return {
    load: () => {
      const cache = nativeHost()?.cache;
      if (cache == null) return kept.value;
      const text = cache.load();
      if (text === "") return null;
      return (JSON.parse(text) as Record<string, string>)[key] ?? null;
    },
    save: (value) => {
      nativeHost()?.cache?.set(key, value);
    },
    swap: (from, to) => {
      const cache = nativeHost()?.cache;
      if (cache != null) return cache.swap(key, from, to);
      kept.value = to;
      return true;
    },
    forget: () => {
      kept.value = null;
    },
  };
}

export class EngineRecords<T> {
  private loaded: { text: string | null; value: T } | null = null;
  private store: RecordStore;
  private readonly parse: (text: string | null) => T;
  private readonly format: (value: T) => string | null;

  constructor(
    store: RecordStore,
    parse: (text: string | null) => T,
    format: (value: T) => string | null,
  ) {
    this.store = store;
    this.parse = parse;
    this.format = format;
  }

  private valueOf(text: string | null): T {
    try {
      return this.parse(text);
    } catch {
      return this.parse(null);
    }
  }

  read(failure: () => Error): T {
    const value = this.tryRead();
    if (value == null) throw failure();
    return value;
  }

  tryRead(): T | null {
    if (this.loaded != null) return this.loaded.value;
    let text: string | null;
    try {
      text = this.store.load();
    } catch (error) {
      console.warn("[nativium] the stored records did not load", error);
      return null;
    }
    const value = this.valueOf(text);
    this.loaded = { text, value };
    return value;
  }

  current(): T | null {
    this.loaded = null;
    return this.tryRead();
  }

  change<R>(edit: (value: T) => R): { result: R } | null {
    try {
      let from = this.loaded == null ? this.store.load() : this.loaded.text;
      for (let count = 0; count < MAX_SWAPS; count++) {
        const value = this.valueOf(from);
        const result = edit(value);
        const text = this.format(value);
        if (this.store.swap(from, text)) {
          this.loaded = { text, value };
          return { result };
        }
        from = this.store.load();
      }
      console.warn("[nativium] the stored records kept changing");
    } catch (error) {
      console.warn("[nativium] the stored records were not saved", error);
    }
    return null;
  }

  async settle<R>(edit: (value: T) => R): Promise<R> {
    let changed = this.change(edit);
    while (changed == null) {
      await new Promise((resolve) => {
        setTimeout(resolve, RECORDS_RETRY_DELAY);
      });
      changed = this.change(edit);
    }
    return changed.result;
  }

  peek(): T | null {
    return this.loaded?.value ?? null;
  }

  save(): void {
    if (this.loaded == null) return;
    const text = this.format(this.loaded.value);
    this.store.save(text);
    this.loaded.text = text;
  }

  reset(store: RecordStore = this.store): void {
    this.store = store;
    this.loaded = null;
    store.forget?.();
  }
}
