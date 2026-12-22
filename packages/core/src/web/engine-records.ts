import { nativeHost } from "#connection";

export type RecordStore = {
  load: () => string | null;
  save: (value: string | null) => void;
};

export const RECORDS_RETRY_DELAY = 60 * 1000;

export function pageRecords(key: string): RecordStore {
  return {
    load: () => {
      const text = nativeHost()?.cache?.load();
      if (text == null || text === "") return null;
      return (JSON.parse(text) as Record<string, string>)[key] ?? null;
    },
    save: (value) => {
      nativeHost()?.cache?.set(key, value);
    },
  };
}

export class EngineRecords<T> {
  private loaded: { value: T } | null = null;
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
    let value: T;
    try {
      value = this.parse(text);
    } catch {
      value = this.parse(null);
    }
    this.loaded = { value };
    return value;
  }

  peek(): T | null {
    return this.loaded?.value ?? null;
  }

  save(): void {
    if (this.loaded != null) this.store.save(this.format(this.loaded.value));
  }

  reset(store: RecordStore = this.store): void {
    this.store = store;
    this.loaded = null;
  }
}
