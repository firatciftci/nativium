import type { HostStorage } from "#host";
import { nativeHost } from "#connection";
import { useFamily } from "#native/linked";
import {
  permissionControls,
  sourceRequest,
  watchPermissions,
} from "#native/permissions";
import type { NotificationRecord } from "./notification-objects.ts";
import type { NotificationResponse } from "./notifications.native.ts";
import { setNotificationBackend } from "./notification-objects.ts";
import Native from "./notifications.native.ts";

type Stored = Omit<NotificationRecord, "data"> & { key: string; data: string };
type Respond = (
  record: NotificationRecord,
  response: NotificationResponse,
) => void;

const STORE_KEY = "nativium:notifications";

const state: {
  records: Map<string, Stored> | null;
  respond: Respond | null;
  watchers: Set<(permission: NotificationPermission) => void>;
} = { records: null, respond: null, watchers: new Set() };

function store(): HostStorage | null {
  return nativeHost()?.cache ?? null;
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (const [index, char] of [...binary].entries())
    bytes[index] = char.codePointAt(0) ?? 0;
  return bytes;
}

function records(): Map<string, Stored> {
  if (state.records != null) return state.records;
  const loaded = new Map<string, Stored>();
  try {
    const text = store()?.load();
    const all = JSON.parse(text == null || text === "" ? "{}" : text) as Record<
      string,
      string
    >;
    const list = JSON.parse(all[STORE_KEY] ?? "[]") as Array<Stored>;
    for (const item of list) loaded.set(item.id, item);
  } catch {}
  state.records = loaded;
  return loaded;
}

function persist(): void {
  const list = [...records().values()];
  store()?.set(STORE_KEY, list.length === 0 ? null : JSON.stringify(list));
}

function recordOf(stored: Stored): NotificationRecord {
  const { key: _key, data, ...rest } = stored;
  return { ...rest, data: fromBase64(data) };
}

function fromState(value: string): NotificationPermission {
  if (value === "granted" || value === "denied") return value;
  return "default";
}

export function notificationPermission(): NotificationPermission {
  const controls = permissionControls();
  if (controls != null)
    return fromState(controls.state("notifications", "prompt"));
  return Native.supported ? fromState(Native.permission()) : "denied";
}

export async function requestNotificationPermission(
  callback?: unknown,
): Promise<NotificationPermission> {
  const current = notificationPermission();
  const answer =
    current === "default"
      ? fromState(await sourceRequest("notifications", "prompt"))
      : current;
  if (typeof callback === "function")
    (callback as (permission: NotificationPermission) => void)(answer);
  return answer;
}

export function watchNotificationPermission(
  watcher: (permission: NotificationPermission) => void,
): void {
  state.watchers.add(watcher);
}

export async function showNotification(
  scope: string,
  record: NotificationRecord,
): Promise<void> {
  useFamily("notifications");
  const id = crypto.randomUUID();
  const key = record.tag === "" ? id : `${scope}#${record.tag}`;
  const all = records();
  for (const [other, stored] of all) if (stored.key === key) all.delete(other);
  all.set(id, { ...record, id, scope, key, data: toBase64(record.data) });
  persist();
  await Native.show({
    id,
    key,
    title: record.title,
    body: record.body,
    isSilent: record.silent === true,
    isRenotify: record.renotify,
    requiresInteraction: record.requireInteraction,
    buttons: record.actions.map(({ action, title }) => ({ action, title })),
    timestamp: record.timestamp,
    showAt: record.showTrigger ?? 0,
  });
}

export async function listNotifications(
  scope: string,
  tag: string,
  isTriggered: boolean,
): Promise<Array<NotificationRecord>> {
  if (!Native.supported) return [];
  const shown = new Set(await Native.displayed());
  const scheduled = new Set(await Native.scheduled());
  const all = records();
  let isPruned = false;
  for (const id of all.keys())
    if (!shown.has(id) && !scheduled.has(id)) {
      all.delete(id);
      isPruned = true;
    }
  if (isPruned) persist();
  return [...all.values()]
    .filter(
      (stored) =>
        stored.scope === scope &&
        (tag === "" || stored.tag === tag) &&
        (isTriggered || shown.has(stored.id)),
    )
    .map((stored) => recordOf(stored));
}

export function closeNotification(id: string): void {
  const all = records();
  const stored = all.get(id);
  if (stored == null) return;
  all.delete(id);
  persist();
  Native.close([stored.key]);
}

export function forgetNotifications(scope: string): void {
  const all = records();
  const keys: Array<string> = [];
  for (const [id, stored] of all)
    if (stored.scope === scope) {
      all.delete(id);
      keys.push(stored.key);
    }
  if (keys.length === 0) return;
  persist();
  Native.close(keys);
}

function responded(response: NotificationResponse): void {
  const all = records();
  const stored = all.get(response.id);
  if (stored == null) return;
  if (response.isClosed) {
    all.delete(response.id);
    persist();
  }
  state.respond?.(recordOf(stored), response);
}

export function listenToNotifications(respond: Respond): void {
  if (state.respond != null || !Native.supported) return;
  state.respond = respond;
  setNotificationBackend({
    permission: notificationPermission,
    close: closeNotification,
  });
  watchPermissions((name) => {
    if (name != null && name !== "notifications") return;
    const permission = notificationPermission();
    for (const watcher of state.watchers) watcher(permission);
  });
  Native.on("responded", responded);
}
