import { sourceState } from "#native/permissions";
import type { BatteryReading, NetworkReading } from "./device.native.ts";
import Device from "./device.native.ts";
import {
  DOMException,
  Event,
  EventTarget,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { sanitizedVibration } from "./vibration.ts";

const INTERNAL = Symbol("device");
const LOCK_TYPES = new Set([
  "any",
  "natural",
  "landscape",
  "portrait",
  "portrait-primary",
  "portrait-secondary",
  "landscape-primary",
  "landscape-secondary",
]);

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function unsignedLong(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
}

function pattern(value: unknown): Array<number> {
  if (
    typeof value === "function" ||
    (typeof value === "object" && value != null)
  ) {
    const iterator: unknown = Reflect.get(value, Symbol.iterator);
    if (iterator != null) {
      if (typeof iterator !== "function")
        throw new TypeError(
          "Failed to execute 'vibrate' on 'Navigator': @@iterator must be a function",
        );
      return Array.from(value as Iterable<unknown>, unsignedLong);
    }
  }
  return [unsignedLong(value)];
}

function isHidden(): boolean {
  return document.visibilityState === "hidden";
}

function didStartVibration(requested: Array<number>): boolean {
  if (isHidden()) return false;
  const durations = sanitizedVibration(requested);
  Device.vibrate(durations.some((duration) => duration > 0) ? durations : []);
  return true;
}

function isVibrationAccepted(...args: Array<unknown>): boolean {
  if (args.length === 0)
    throw new TypeError(
      "Failed to execute 'vibrate' on 'Navigator': 1 argument required, but only 0 present.",
    );
  return didStartVibration(pattern(args[0]));
}

const sentinels = slotted<{ isReleased: boolean }>();
const held = new Set<WakeLockSentinel>();

function releaseSentinel(sentinel: WakeLockSentinel): void {
  const slot = sentinels.slot(sentinel);
  if (slot.isReleased) return;
  slot.isReleased = true;
  held.delete(sentinel);
  if (held.size === 0) Device.keepAwake(false);
  sentinel.dispatchEvent(new Event("release"));
}

export class WakeLockSentinel extends EventTarget {
  declare onrelease: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegal("WakeLockSentinel");
    sentinels.slots.set(this, { isReleased: false });
  }

  get released(): boolean {
    return sentinels.slot(this).isReleased;
  }

  get type(): string {
    sentinels.slot(this);
    return "screen";
  }

  async release(): Promise<void> {
    releaseSentinel(this);
  }
}

withEventHandlers(WakeLockSentinel, ["release"]);
idl(WakeLockSentinel);

export class WakeLock {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegal("WakeLock");
  }

  async request(type: unknown = "screen"): Promise<WakeLockSentinel> {
    const name = String(type);
    if (name !== "screen")
      throw new TypeError(
        `Failed to execute 'request' on 'WakeLock': The provided value '${name}' is not a valid enum value of type WakeLockType.`,
      );
    if (isHidden())
      throw new DOMException(
        "The requesting page is not visible",
        "NotAllowedError",
      );
    if ((await sourceState("screen-wake-lock", "granted")) !== "granted")
      throw new DOMException(
        "Wake Lock permission request denied",
        "NotAllowedError",
      );
    if (isHidden())
      throw new DOMException(
        "The requesting page is not visible",
        "NotAllowedError",
      );
    const sentinel = new WakeLockSentinel(INTERNAL);
    if (held.size === 0) Device.keepAwake(true);
    held.add(sentinel);
    return sentinel;
  }
}

idl(WakeLock);

export function releaseWakeLocks(): void {
  for (const sentinel of held) releaseSentinel(sentinel);
}

const current = { type: "portrait-primary", angle: 0 };
const pendingLock: { reject: ((error: unknown) => void) | null } = {
  reject: null,
};

async function applyLock(
  type: string,
  lock: PromiseWithResolvers<void>,
): Promise<void> {
  try {
    await Device.lockOrientation(type);
    if (pendingLock.reject === lock.reject) lock.resolve();
  } catch (error) {
    if (pendingLock.reject === lock.reject) lock.reject(error);
  } finally {
    if (pendingLock.reject === lock.reject) pendingLock.reject = null;
  }
}

function cancelLock(): void {
  const { reject } = pendingLock;
  pendingLock.reject = null;
  reject?.(
    new DOMException(
      "A call to screen.orientation.lock() or screen.orientation.unlock() canceled this call.",
      "AbortError",
    ),
  );
}

export class ScreenOrientation extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegal("ScreenOrientation");
  }

  get type(): string {
    return current.type;
  }

  get angle(): number {
    return current.angle;
  }

  async lock(...args: Array<unknown>): Promise<void> {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'lock' on 'ScreenOrientation': 1 argument required, but only 0 present.",
      );
    const type = String(args[0]);
    if (!LOCK_TYPES.has(type))
      throw new TypeError(
        `Failed to execute 'lock' on 'ScreenOrientation': The provided value '${type}' is not a valid enum value of type OrientationLockType.`,
      );
    if (isHidden())
      throw new DOMException(
        "The page needs to be fully active and visible to lock the screen orientation.",
        "SecurityError",
      );
    cancelLock();
    const lock = Promise.withResolvers<void>();
    pendingLock.reject = lock.reject;
    void applyLock(type, lock);
    await lock.promise;
  }

  unlock(): void {
    cancelLock();
    Device.unlockOrientation();
  }
}

withEventHandlers(ScreenOrientation, ["change"]);
idl(ScreenOrientation);

const orientations: { value: ScreenOrientation | null } = { value: null };

export function screenOrientation(): ScreenOrientation {
  orientations.value ??= new ScreenOrientation(INTERNAL);
  return orientations.value;
}

export function orientationAngle(): number {
  return current.angle;
}

export function didOrientationChange(): boolean {
  if (!Device.supported) return false;
  const next = Device.orientation();
  if (next.type === current.type && next.angle === current.angle) return false;
  current.type = next.type;
  current.angle = next.angle;
  return true;
}

export function orientationChanged(): void {
  orientations.value?.dispatchEvent(new Event("change"));
}

const batteries = slotted<BatteryReading>();
const BATTERY_EVENTS: Array<[keyof BatteryReading, string]> = [
  ["charging", "chargingchange"],
  ["chargingTime", "chargingtimechange"],
  ["dischargingTime", "dischargingtimechange"],
  ["level", "levelchange"],
];

export class BatteryManager extends EventTarget {
  declare onchargingchange: ((event: Event) => void) | null;
  declare onchargingtimechange: ((event: Event) => void) | null;
  declare ondischargingtimechange: ((event: Event) => void) | null;
  declare onlevelchange: ((event: Event) => void) | null;

  constructor(token?: symbol, reading?: BatteryReading) {
    super();
    if (token !== INTERNAL || reading == null) throw illegal("BatteryManager");
    batteries.slots.set(this, { ...reading });
  }

  get charging(): boolean {
    return batteries.slot(this).charging;
  }

  get chargingTime(): number {
    return batteries.slot(this).chargingTime;
  }

  get dischargingTime(): number {
    return batteries.slot(this).dischargingTime;
  }

  get level(): number {
    return batteries.slot(this).level;
  }
}

withEventHandlers(BatteryManager, [
  "chargingchange",
  "chargingtimechange",
  "dischargingtimechange",
  "levelchange",
]);
idl(BatteryManager);

const battery: { promise: Promise<BatteryManager> | null } = { promise: null };

async function openBattery(): Promise<BatteryManager> {
  const manager = new BatteryManager(INTERNAL, Device.battery());
  Device.on("batteryChanged", (reading) => {
    const slot = batteries.slot(manager);
    const changed = BATTERY_EVENTS.filter(
      ([key]) => slot[key] !== reading[key],
    );
    Object.assign(slot, reading);
    for (const [, type] of changed) manager.dispatchEvent(new Event(type));
  });
  return manager;
}

function getBattery(): PromiseLike<BatteryManager> {
  battery.promise ??= openBattery();
  return battery.promise;
}

type Connection = {
  type: string;
  effectiveType: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
};

function connectionOf(reading: NetworkReading): Connection {
  const rtt = Math.min(3000, Math.round(reading.rtt / 25) * 25);
  const kbps = Math.round((reading.downlink * 1000) / 25) * 25;
  return {
    type: reading.type,
    effectiveType:
      reading.rtt >= 2010
        ? "slow-2g"
        : reading.rtt >= 1420
          ? "2g"
          : reading.rtt >= 272
            ? "3g"
            : "4g",
    rtt,
    downlink: Math.min(10, kbps / 1000),
    downlinkMax: reading.downlinkMax,
    saveData: reading.saveData,
  };
}

const connections = slotted<Connection>();

export class NetworkInformation extends EventTarget {
  declare onchange: ((event: Event) => void) | null;
  declare ontypechange: ((event: Event) => void) | null;

  constructor(token?: symbol, reading?: NetworkReading) {
    super();
    if (token !== INTERNAL || reading == null)
      throw illegal("NetworkInformation");
    connections.slots.set(this, connectionOf(reading));
  }

  get type(): string {
    return connections.slot(this).type;
  }

  get effectiveType(): string {
    return connections.slot(this).effectiveType;
  }

  get rtt(): number {
    return connections.slot(this).rtt;
  }

  get downlink(): number {
    return connections.slot(this).downlink;
  }

  get downlinkMax(): number {
    return connections.slot(this).downlinkMax;
  }

  get saveData(): boolean {
    return connections.slot(this).saveData;
  }
}

withEventHandlers(NetworkInformation, ["change", "typechange"]);
idl(NetworkInformation);

const network: { info: NetworkInformation | null } = { info: null };

function connection(): NetworkInformation {
  if (network.info != null) return network.info;
  const info = new NetworkInformation(INTERNAL, Device.network());
  network.info = info;
  Device.on("networkChanged", (reading) => {
    const state = connections.slot(info);
    const next = connectionOf(reading);
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    const isTypeChanged = next.type !== state.type;
    Object.assign(state, next);
    info.dispatchEvent(new Event("change"));
    if (isTypeChanged) info.dispatchEvent(new Event("typechange"));
  });
  return info;
}

function badgeError(message: string): TypeError {
  return new TypeError(
    `Failed to execute 'setAppBadge' on 'Navigator': ${message}`,
  );
}

function badgeCount(value: unknown): number {
  if (typeof value === "bigint")
    throw badgeError("Cannot convert a BigInt value to a number");
  const number = Number(value);
  if (Number.isNaN(number))
    throw badgeError("Value is not of type 'unsigned long long'.");
  if (!Number.isFinite(number))
    throw badgeError("Value is infinite and not of type 'unsigned long long'.");
  const count = Math.trunc(number);
  if (count < 0 || count > Number.MAX_SAFE_INTEGER)
    throw badgeError("Value is outside the 'unsigned long long' value range.");
  return count + 0;
}

async function setAppBadge(...args: Array<unknown>): Promise<void> {
  const [contents] = args;
  Device.setBadge(contents === undefined ? null : badgeCount(contents));
}

async function clearAppBadge(): Promise<void> {
  Device.setBadge(0);
}

export function installDevice(): Record<string, unknown> {
  if (!Device.supported) return {};
  return {
    setAppBadge,
    clearAppBadge,
    vibrate: isVibrationAccepted,
    wakeLock: new WakeLock(INTERNAL),
    getBattery,
    get connection() {
      return connection();
    },
  };
}

export function deviceInterfaces(): Record<string, unknown> {
  if (!Device.supported) return {};
  return {
    BatteryManager,
    NetworkInformation,
    ScreenOrientation,
    WakeLock,
    WakeLockSentinel,
  };
}
