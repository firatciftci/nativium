export class HeadlessSecureStorage {
  private readonly items = new Map<
    string,
    { value: string; isProtected: boolean }
  >();

  canAuthenticate = true;
  authentication: "allow" | "cancel" = "allow";
  readonly prompts: Array<string> = [];

  isProtected(key: string): boolean {
    return this.items.get(key)?.isProtected === true;
  }

  changeEnrollment(): void {
    for (const [key, item] of this.items)
      if (item.isProtected) this.items.delete(key);
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      get: async (key: string, prompt: string) => {
        const item = this.items.get(key);
        if (item == null) return null;
        if (!item.isProtected) return item.value;
        this.prompts.push(prompt);
        if (this.authentication === "cancel")
          throw new DOMException(
            "The user canceled authentication",
            "NotAllowedError",
          );
        return item.value;
      },
      set: async (key: string, value: string, isProtected: boolean) => {
        if (isProtected && !this.canAuthenticate)
          throw new DOMException(
            "This device has no biometrics enrolled",
            "NotSupportedError",
          );
        this.items.set(key, { value, isProtected });
      },
      delete: async (key: string) => {
        this.items.delete(key);
      },
      canAuthenticate: () => this.canAuthenticate,
    };
  }
}
