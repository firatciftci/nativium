import { useFamily } from "#native/linked";
import {
  permissionControls,
  sourceRequest,
  watchPermissions,
} from "#native/permissions";
import { WriteQueue } from "#native/write-queue";
import type {
  NotificationRecord,
  NotificationToShow,
  StoredNotification,
} from "./notification-objects.ts";
import type {
  NotificationRequest,
  NotificationResponse,
} from "./notifications.native.ts";
import {
  didRunClaimed,
  EngineRecords,
  isClaimed,
  pageRecords,
} from "./engine-records.ts";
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
const calls = new WriteQueue();
const showing = new Set<string>();

function claimOf(id: string): string {
  return JSON.stringify([STORE_KEY, id]);
}

export async function showInTurn(
  request: NotificationRequest,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  showing.add(request.id);
  try {
    await didRunClaimed(claimOf(request.id), async () => {
      await calls.add(request.key, async () => {
        if (isCurrent()) await Native.show(request);
      });
      return true;
    });
  } finally {
    showing.delete(request.id);
  }
}

export function closeInTurn(keys: Array<string>): void {
  for (const key of keys)
    void calls.add(key, async () => {
      Native.close([key]);
    });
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
  record: NotificationToShow,
): Promise<void> {
  useFamily("notifications");
  const stored = storedNotification(scope, record);
  records.changeOrThrow(
    (all) => {
      for (const [other, item] of all)
        if (item.key === stored.key) all.delete(other);
      all.set(stored.id, stored);
    },
    () =>
      new DOMException(
        "Notification data could not be persisted.",
        "UnknownError",
      ),
  );
  await showInTurn(
    notificationRequest(stored, record.shown),
    () => records.current()?.has(stored.id) === true,
  );
}

export async function listNotifications(
  scope: string,
  tag: string,
  isTriggered: boolean,
): Promise<Array<NotificationRecord>> {
  if (!Native.supported) return [];
  const settled = [...(records.current()?.keys() ?? [])].filter(
    (id) => !showing.has(id) && !isClaimed(claimOf(id)),
  );
  const displayed = await Native.displayed();
  const shown = new Set(displayed.map(({ id }) => id));
  const scheduled = new Set(await Native.scheduled());
  const isUpdated = (stored: Map<string, Stored>): boolean => {
    let hasChanged = false;
    for (const { id, record } of displayed) {
      if (record === "" || stored.has(id)) continue;
      stored.set(id, parsed(record));
      hasChanged = true;
    }
    for (const id of settled)
      if (!shown.has(id) && !scheduled.has(id) && stored.delete(id))
        hasChanged = true;
    return hasChanged;
  };
  const all = new Map(records.current());
  if (isUpdated(all)) records.change(isUpdated);
  return [...all.values()]
    .filter(
      (stored) =>
        stored.scope === scope &&
        (tag === "" || stored.tag === tag) &&
        (shown.has(stored.id) || (isTriggered && scheduled.has(stored.id))),
    )
    .map((stored) => storedRecord(stored));
}

async function closeDisplayed(id: string): Promise<void> {
  const displayed = await Native.displayed();
  const record = displayed.find((shown) => shown.id === id)?.record ?? "";
  if (record !== "") closeInTurn([parsed(record).key]);
}

function take(id: string): { result: Stored | undefined } | null {
  return records.change((all) => {
    const stored = all.get(id);
    all.delete(id);
    return stored;
  });
}

export function closeNotification(id: string): void {
  const closed = take(id);
  if (closed == null) void closeDisplayed(id);
  else if (closed.result != null) closeInTurn([closed.result.key]);
}

export function forgetNotifications(scope: string): void {
  const forgotten = records.change((all) => {
    const keys: Array<string> = [];
    for (const [id, stored] of all)
      if (stored.scope === scope) {
        all.delete(id);
        keys.push(stored.key);
      }
    return keys;
  });
  if (forgotten != null) closeInTurn(forgotten.result);
}

function parsed(record: string): Stored {
  return JSON.parse(record) as Stored;
}

function responded(response: NotificationResponse): void {
  const found = response.isClosed
    ? take(response.id)?.result
    : records.current()?.get(response.id);
  const stored =
    found ?? (response.record === "" ? undefined : parsed(response.record));
  if (stored == null) return;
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
