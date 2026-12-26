import type { PermissionDetails, PermissionState } from "#native/permissions";
import {
  permissionControls,
  permissionSource,
  sourceRequest,
  sourceState,
  watchPermissions,
} from "#native/permissions";
import "#native/permissions.native";
import {
  DOMException,
  Event,
  EventTarget,
  keepWhileListening,
  LISTENER_CHANGED,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";

const QUERY = "Failed to execute 'query' on 'Permissions': ";

const DISABLED: Record<string, string> = {
  "ambient-light-sensor": "GenericSensorExtraClasses flag is not enabled.",
  fullscreen: "Fullscreen Permission only supports allowWithoutGesture:true.",
  nfc: "Web NFC is not enabled.",
  "speaker-selection": "The Speaker Selection API is not enabled.",
  "system-wake-lock": "System Wake Lock is not enabled.",
};

const INTERNAL_NAMES: Record<string, string> = {
  accelerometer: "sensors",
  "background-fetch": "background_fetch",
  "background-sync": "background_sync",
  camera: "video_capture",
  "captured-surface-control": "captured-surface-control",
  "clipboard-read": "clipboard_read",
  "clipboard-write": "clipboard_write",
  "display-capture": "display_capture",
  geolocation: "geolocation",
  gyroscope: "sensors",
  "idle-detection": "idle_detection",
  "keyboard-lock": "keyboard-lock",
  "local-fonts": "local_fonts",
  "local-network": "local-network",
  "local-network-access": "local-network-access",
  "loopback-network": "loopback-network",
  magnetometer: "sensors",
  microphone: "audio_capture",
  midi: "midi",
  notifications: "notifications",
  "payment-handler": "payment_handler",
  "periodic-background-sync": "periodic_background_sync",
  "persistent-storage": "durable_storage",
  "pointer-lock": "pointer-lock",
  push: "notifications",
  "screen-wake-lock": "screen_wake_lock",
  "storage-access": "storage-access",
  "web-app-installation": "web-app-installation",
  "window-management": "window-management",
};

const FAMILY_NAMES = new Set([
  "camera",
  "geolocation",
  "microphone",
  "notifications",
]);

type Target = { name: string; key: string; fallback: PermissionState };

function target(descriptor: unknown): Target {
  if (
    descriptor == null ||
    (typeof descriptor !== "object" && typeof descriptor !== "function")
  )
    throw new TypeError(`${QUERY}parameter 1 is not of type 'object'.`);
  const raw: unknown = Reflect.get(descriptor, "name");
  if (raw === undefined)
    throw new TypeError(
      `${QUERY}Failed to read the 'name' property from 'PermissionDescriptor': Required member is undefined.`,
    );
  const name = String(raw);
  const internal = INTERNAL_NAMES[name];
  if (internal == null) {
    if (DISABLED[name] != null)
      throw new TypeError(`${QUERY}${DISABLED[name]}`);
    if (permissionSource(name) != null)
      return { name, key: name, fallback: "prompt" };
    throw new TypeError(
      `${QUERY}Failed to read the 'name' property from 'PermissionDescriptor': The provided value '${name}' is not a valid enum value of type PermissionName.`,
    );
  }
  if (name === "push" && Reflect.get(descriptor, "userVisibleOnly") !== true)
    throw new DOMException(
      `${QUERY}Push Permission without userVisibleOnly:true isn't supported yet.`,
      "NotSupportedError",
    );
  const key = name === "push" ? "notifications" : name;
  const isUnbacked =
    FAMILY_NAMES.has(key) &&
    permissionSource(key) == null &&
    permissionControls() == null;
  return {
    name: internal,
    key,
    fallback:
      key === "persistent-storage"
        ? "granted"
        : isUnbacked
          ? "denied"
          : "prompt",
  };
}

type Resolved = Target & { state: PermissionState };
type Waiting = {
  resolve: (slot: Resolved) => void;
  reject: (error: unknown) => void;
};

const INTERNAL = Symbol("permissions");
const statuses = slotted<Resolved>();
const live = new Set<WeakRef<PermissionStatus>>();
const waiting = new Map<number, Waiting>();

async function resolveHere(descriptor: unknown): Promise<Resolved> {
  const found = target(descriptor);
  return { ...found, state: await sourceState(found.key, found.fallback) };
}

const resolver: {
  resolve: (descriptor: unknown) => Promise<Resolved>;
  state: (slot: Resolved) => Promise<PermissionState>;
} = {
  resolve: resolveHere,
  state: async (slot) => sourceState(slot.key, slot.fallback),
};

function plainDescriptor(descriptor: unknown): unknown {
  if (
    descriptor == null ||
    (typeof descriptor !== "object" && typeof descriptor !== "function")
  )
    return null;
  const raw: unknown = Reflect.get(descriptor, "name");
  return {
    name: raw === undefined ? undefined : String(raw),
    userVisibleOnly: Reflect.get(descriptor, "userVisibleOnly") === true,
  };
}

export async function permissionAnswer(
  descriptor: unknown,
): Promise<[isResolved: boolean, payload: unknown]> {
  try {
    return [true, await resolver.resolve(descriptor)];
  } catch (error) {
    return [
      false,
      error instanceof Error
        ? [error.name, error.message]
        : ["Error", String(error)],
    ];
  }
}

async function currentState(slot: Resolved): Promise<PermissionState> {
  try {
    return await resolver.state(slot);
  } catch {
    return slot.state;
  }
}

export function relayPermissions(
  send: (id: number, descriptor: unknown) => void,
): void {
  const counter = { next: 1 };
  resolver.resolve = async (descriptor) => {
    const plain = plainDescriptor(descriptor);
    const id = counter.next;
    counter.next += 1;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      send(id, plain);
    });
  };
  resolver.state = async (slot) => {
    const resolved = await resolver.resolve({
      name: slot.key,
      userVisibleOnly: true,
    });
    return resolved.state;
  };
}

export function permissionReplied(
  id: number,
  isResolved: boolean,
  payload: unknown,
): void {
  const found = waiting.get(id);
  waiting.delete(id);
  if (found == null) return;
  if (isResolved) {
    found.resolve(payload as Resolved);
    return;
  }
  const [name, message] = payload as [string, string];
  found.reject(
    name === "TypeError"
      ? new TypeError(message)
      : new DOMException(message, name),
  );
}

export class PermissionStatus extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol, slot?: Resolved) {
    super();
    if (token !== INTERNAL || slot == null)
      throw new TypeError(
        "Failed to construct 'PermissionStatus': Illegal constructor",
      );
    statuses.slots.set(this, slot);
  }

  override [LISTENER_CHANGED](type: string): void {
    if (type === "change") keepWhileListening(globalThis, this, type);
  }

  get name(): string {
    return statuses.slot(this).name;
  }

  get state(): PermissionState {
    return statuses.slot(this).state;
  }
}

withEventHandlers(PermissionStatus, ["change"]);
idl(PermissionStatus);

export class Permissions {
  constructor(token?: symbol) {
    if (token !== INTERNAL)
      throw new TypeError(
        "Failed to construct 'Permissions': Illegal constructor",
      );
  }

  async query(descriptor: unknown): Promise<PermissionStatus> {
    const status = new PermissionStatus(
      INTERNAL,
      await resolver.resolve(descriptor),
    );
    live.add(new WeakRef(status));
    return status;
  }
}

idl(Permissions);

async function refresh(key: string | null): Promise<void> {
  for (const reference of live) {
    const status = reference.deref();
    if (status == null) {
      live.delete(reference);
      continue;
    }
    const slot = statuses.slot(status);
    if (key != null && slot.key !== key) continue;
    const state = await currentState(slot);
    if (state === slot.state) continue;
    slot.state = state;
    status.dispatchEvent(new Event("change"));
  }
}

watchPermissions((key) => {
  void refresh(key);
});

export function installPermissions(): { permissions: Permissions } {
  for (const [name, value] of [
    ["Permissions", Permissions],
    ["PermissionStatus", PermissionStatus],
  ] as const)
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      configurable: true,
    });
  return { permissions: new Permissions(INTERNAL) };
}

export async function permissionDetails(
  name: string,
): Promise<PermissionDetails> {
  const { key, fallback } = target({ name, userVisibleOnly: true });
  const source = permissionControls() == null ? permissionSource(key) : null;
  const details = await source?.details?.();
  if (details != null) return details;
  const state = await sourceState(key, fallback);
  return {
    state,
    canAsk: state === "prompt",
    limited: false,
    provisional: false,
    precise: state === "granted",
    background: false,
  };
}

export async function requestPermission(
  name: string,
  options: Record<string, unknown> = {},
): Promise<PermissionState> {
  const { key, fallback } = target({ name, userVisibleOnly: true });
  const state = await sourceState(key, fallback);
  if (state !== "prompt") return state;
  return sourceRequest(key, fallback, options);
}
