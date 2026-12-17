export class HeadlessExtensionStorage {
  readonly values = new Map<string, unknown>();
  readonly reloads: Array<string> = [];

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      get: (key: string) => this.values.get(key) ?? null,
      set: (key: string, value: unknown) => {
        this.values.set(key, value);
      },
      delete: (key: string) => {
        this.values.delete(key);
      },
      keys: () => [...this.values.keys()],
      reloadWidgets: (kind: string) => {
        this.reloads.push(kind);
      },
    };
  }
}
