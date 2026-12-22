import { useFamily } from "#native/linked";
import {
  permissionControls,
  sourceRequest,
  watchPermissions,
} from "#native/permissions";
import type {
  NotificationRecord,
  StoredNotification,
} from "./notification-objects.ts";
import type { NotificationResponse } from "./notifications.native.ts";
import { EngineRecords, pageRecords } from "./engine-records.ts";
import { DOMException } from "./events.ts";
import {
  notificationRequest,
  setNotificationBackend,
  storedNotification,
  storedRecord,
} from "./notification-objects.ts";
import Native from "./notifications.native.ts";

type Stored = StoredNotification;
type Respond = (
  record: NotificationRecord,
  response: NotificationResponse,
) => void;

const STORE_KEY = "nativium:notifications";

const records = new EngineRecords<Map<string, Stored>>(
  pageRecords(STORE_KEY),
  (text) =>
    new Map(
      (JSON.parse(text ?? "[]") as Array<Stored>).map((item) => [
        item.id,
        item,
      ]),
    ),
  (all) => (all.size === 0 ? null : JSON.stringify([...all.values()])),
);
const state: {
  respond: Respond | null;
  watchers: Set<(permission: NotificationPermission) => void>;
} = { respond: null, watchers: new Set() };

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
  const stored = storedNotification(scope, record);
  const all = records.read(
    () =>
      new DOMException(
        "Notification data could not be persisted.",
        "UnknownError",
      ),
  );
  for (const [other, item] of all)
    if (item.key === stored.key) all.delete(other);
  all.set(stored.id, stored);
  records.save();
  await Native.show(notificationRequest(stored));
}

export async function listNotifications(
  scope: string,
  tag: string,
  isTriggered: boolean,
): Promise<Array<NotificationRecord>> {
  if (!Native.supported) return [];
  const displayed = await Native.displayed();
  const shown = new Set(displayed.map(({ id }) => id));
  const scheduled = new Set(await Native.scheduled());
  const all = records.tryRead() ?? new Map<string, Stored>();
  for (const { id, record } of displayed)
    if (record !== "" && !all.has(id)) all.set(id, parsed(record));
  let isPruned = false;
  for (const id of all.keys())
    if (!shown.has(id) && !scheduled.has(id)) {
      all.delete(id);
      isPruned = true;
    }
  if (isPruned) records.save();
  return [...all.values()]
    .filter(
      (stored) =>
        stored.scope === scope &&
        (tag === "" || stored.tag === tag) &&
        (isTriggered || shown.has(stored.id)),
    )
    .map((stored) => storedRecord(stored));
}

async function closeDisplayed(id: string): Promise<void> {
  const displayed = await Native.displayed();
  const record = displayed.find((shown) => shown.id === id)?.record ?? "";
  if (record !== "") Native.close([parsed(record).key]);
}

export function closeNotification(id: string): void {
  const all = records.tryRead();
  if (all == null) {
    void closeDisplayed(id);
    return;
  }
  const stored = all.get(id);
  if (stored == null) return;
  all.delete(id);
  records.save();
  Native.close([stored.key]);
}

export function forgetNotifications(scope: string): void {
  const all = records.tryRead();
  if (all == null) return;
  const keys: Array<string> = [];
  for (const [id, stored] of all)
    if (stored.scope === scope) {
      all.delete(id);
      keys.push(stored.key);
    }
  if (keys.length === 0) return;
  records.save();
  Native.close(keys);
}

function parsed(record: string): Stored {
  return JSON.parse(record) as Stored;
}

function responded(response: NotificationResponse): void {
  const all = records.tryRead();
  const stored =
    all?.get(response.id) ??
    (response.record === "" ? undefined : parsed(response.record));
  if (stored == null) return;
  if (response.isClosed) {
    all?.delete(response.id);
    records.save();
  }
  state.respond?.(storedRecord(stored), response);
}

export function listenToNotifications(respond: Respond): void {
  records.reset();
  if (!Native.supported || state.respond != null) return;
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
