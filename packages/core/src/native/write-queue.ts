export class WriteQueue {
  readonly #last = new Map<string, Promise<void>>();

  pending(key: string): Promise<void> | undefined {
    return this.#last.get(key);
  }

  async add(key: string, write: () => Promise<void>): Promise<void> {
    const before = this.#last.get(key);
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#last.set(key, promise);
    try {
      if (before != null) await before;
      await write();
    } finally {
      if (this.#last.get(key) === promise) this.#last.delete(key);
      resolve();
    }
  }
}
