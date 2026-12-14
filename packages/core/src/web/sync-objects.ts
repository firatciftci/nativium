import { DOMException, missingArguments } from "./events.ts";
import { idl, slotted } from "./idl.ts";

export type SyncBackend = {
  register: (scope: string, tag: string) => Promise<void>;
  tags: (scope: string) => Promise<Array<string>>;
  registerPeriodic: (
    scope: string,
    tag: string,
    minInterval: number,
  ) => Promise<void>;
  periodicTags: (scope: string) => Promise<Array<string>>;
  unregisterPeriodic: (scope: string, tag: string) => Promise<void>;
};

type ManagerSlot = {
  scope: string;
  backend: SyncBackend;
  isActive: () => boolean;
};

const INTERNAL = Symbol("sync");
const managers = slotted<ManagerSlot>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function checkActive(slot: ManagerSlot, owner: string): void {
  if (!slot.isActive())
    throw new DOMException(
      `Failed to execute 'register' on '${owner}': Registration failed - no active Service Worker`,
      "InvalidStateError",
    );
}

function minIntervalOf(options: unknown): number {
  if (options == null) return 0;
  if (typeof options !== "object" && typeof options !== "function")
    throw new TypeError(
      "Failed to execute 'register' on 'PeriodicSyncManager': The provided value is not of type 'BackgroundSyncOptions'.",
    );
  const raw: unknown = Reflect.get(options, "minInterval");
  if (raw === undefined) return 0;
  const prefix =
    "Failed to execute 'register' on 'PeriodicSyncManager': Failed to read the 'minInterval' property from 'BackgroundSyncOptions': ";
  const value = Number(raw);
  if (!Number.isFinite(value))
    throw new TypeError(`${prefix}Value is not of type 'unsigned long long'.`);
  const whole = Math.trunc(value);
  if (whole < 0 || whole > Number.MAX_SAFE_INTEGER)
    throw new TypeError(
      `${prefix}Value is outside the 'unsigned long long' value range.`,
    );
  return whole;
}

export class SyncManager {
  constructor(token?: symbol, slot?: ManagerSlot) {
    if (token !== INTERNAL || slot == null)
      throw illegalConstructor("SyncManager");
    managers.slots.set(this, slot);
  }

  async register(...args: Array<unknown>): Promise<void> {
    if (args.length === 0)
      throw missingArguments("SyncManager", 1, 0, "register");
    const slot = managers.slot(this);
    const tag = String(args[0]);
    checkActive(slot, "SyncManager");
    await slot.backend.register(slot.scope, tag);
  }

  async getTags(): Promise<Array<string>> {
    const slot = managers.slot(this);
    return slot.backend.tags(slot.scope);
  }
}
idl(SyncManager);

export class PeriodicSyncManager {
  constructor(token?: symbol, slot?: ManagerSlot) {
    if (token !== INTERNAL || slot == null)
      throw illegalConstructor("PeriodicSyncManager");
    managers.slots.set(this, slot);
  }

  async register(...args: Array<unknown>): Promise<void> {
    if (args.length === 0)
      throw missingArguments("PeriodicSyncManager", 1, 0, "register");
    const slot = managers.slot(this);
    const tag = String(args[0]);
    const minInterval = minIntervalOf(args[1]);
    checkActive(slot, "PeriodicSyncManager");
    await slot.backend.registerPeriodic(slot.scope, tag, minInterval);
  }

  async getTags(): Promise<Array<string>> {
    const slot = managers.slot(this);
    return slot.backend.periodicTags(slot.scope);
  }

  async unregister(...args: Array<unknown>): Promise<void> {
    if (args.length === 0)
      throw missingArguments("PeriodicSyncManager", 1, 0, "unregister");
    const slot = managers.slot(this);
    await slot.backend.unregisterPeriodic(slot.scope, String(args[0]));
  }
}
idl(PeriodicSyncManager);

export function createSyncManagers(
  scope: string,
  backend: SyncBackend,
  isActive: () => boolean,
): { sync: SyncManager; periodicSync: PeriodicSyncManager } {
  const slot = { scope, backend, isActive };
  return {
    sync: new SyncManager(INTERNAL, slot),
    periodicSync: new PeriodicSyncManager(INTERNAL, slot),
  };
}
