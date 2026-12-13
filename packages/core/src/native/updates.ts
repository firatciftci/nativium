import Native from "#web/updates.native";

export type BundleVersion = { readonly id: string; readonly created: string };

export class BundleUpdates extends EventTarget {
  get supported(): boolean {
    return Native.supported;
  }

  get active(): BundleVersion | null {
    return Native.supported ? Native.active() : null;
  }

  get waiting(): BundleVersion | null {
    return Native.supported ? Native.waiting() : null;
  }

  async update(): Promise<BundleVersion | null> {
    if (!Native.supported) return null;
    const found = await Native.check();
    if (found != null) this.dispatchEvent(new Event("updatefound"));
    return found;
  }
}

export const updates: BundleUpdates = new BundleUpdates();

export function installUpdates(): void {
  Reflect.set(globalThis, Symbol.for("nativium.started"), () => {
    if (!Native.supported) return;
    requestAnimationFrame(() => {
      setTimeout(() => {
        Native.ready();
      }, 0);
    });
  });
}
