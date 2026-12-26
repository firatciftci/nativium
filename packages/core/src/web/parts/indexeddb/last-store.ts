import type {
  DataStore,
  Entry,
  HostDataStore,
  Range,
  ReadOptions,
  StoreOp,
  WriteOptions,
} from "#web/data-store";

export class LastStore implements DataStore {
  private readonly store: HostDataStore;
  private readonly waiting = new Set<() => void>();
  private isLast = false;

  constructor(store: HostDataStore) {
    this.store = store;
  }

  private async ask<T>(later: () => Promise<T>, now: () => T): Promise<T> {
    if (this.isLast) return now();
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const finish = (): void => {
      try {
        resolve(now());
      } catch (error) {
        reject(error);
      }
    };
    this.waiting.add(finish);
    try {
      return await Promise.race([later(), promise]);
    } finally {
      this.waiting.delete(finish);
    }
  }

  async readRanges(
    ranges: Array<Range>,
    options?: ReadOptions,
  ): Promise<Array<Array<Entry>>> {
    return this.ask(
      async () => this.store.readRanges(ranges, options),
      () => this.store.readRangesNow(ranges, options),
    );
  }

  async read(
    lower: Uint8Array,
    upper: Uint8Array,
    options?: ReadOptions,
  ): Promise<Array<Entry>> {
    const [entries] = await this.readRanges([[lower, upper]], options);
    return entries ?? [];
  }

  async write(ops: Array<StoreOp>, options?: WriteOptions): Promise<void> {
    if (ops.length === 0) return;
    const { done, doneNow } = this.store.send(ops, options);
    await this.ask(done, doneNow);
  }

  estimate(): ReturnType<DataStore["estimate"]> {
    return this.store.estimate();
  }

  finish(): void {
    this.isLast = true;
    for (const finish of this.waiting) finish();
  }
}
