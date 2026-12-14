import type { BundleVersion } from "./updates.ts";

export type { BundleVersion } from "./updates.ts";

export class BundleUpdates extends EventTarget {
  get supported(): boolean {
    return false;
  }

  get active(): BundleVersion | null {
    return null;
  }

  get waiting(): BundleVersion | null {
    return null;
  }

  async update(): Promise<BundleVersion | null> {
    return null;
  }
}

export const updates: BundleUpdates = new BundleUpdates();
