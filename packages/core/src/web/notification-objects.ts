import type { NotificationRequest } from "./notifications.native.ts";
import { deserialize, serializeMessage } from "./clone.ts";
import { EventTarget, missingArguments, withEventHandlers } from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { shownImage } from "./load.ts";
import { sanitizedVibration } from "./vibration.ts";

export type NotificationAction = {
  action: string;
  title: string;
  icon: string;
};

export type NotificationRecord = {
  id: string;
  scope: string;
  title: string;
  dir: string;
  lang: string;
  body: string;
  tag: string;
  icon: string;
  image: string;
  badge: string;
  vibrate: Array<number>;
  timestamp: number;
  requireInteraction: boolean;
  silent: boolean | null;
  renotify: boolean;
  showTrigger: number | null;
  data: Uint8Array<ArrayBuffer>;
  actions: Array<NotificationAction>;
};

type NotificationPictures = Pick<
  NotificationRecord,
  "actions" | "badge" | "icon" | "image"
>;

export type NotificationToShow = NotificationRecord & {
  shown: NotificationPictures;
};

export type NotificationBackend = {
  permission: () => NotificationPermission;
  close: (id: string) => void;
};

export const MAX_ACTIONS = 2;

const INTERNAL = Symbol("notification");
const DIRECTIONS = new Set(["auto", "ltr", "rtl"]);
const SHOW =
  "Failed to execute 'showNotification' on 'ServiceWorkerRegistration': ";

const backends: { current: NotificationBackend } = {
  current: { permission: () => "denied", close: () => {} },
};

export function setNotificationBackend(backend: NotificationBackend): void {
  backends.current = backend;
}

const MAX_TRIGGER_DELAY = 367 * 24 * 60 * 60 * 1000;
const TWO_64 = 2 ** 64;

function unsignedLongLong(value: unknown): number {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) return 0;
  if (number < 0) return number + TWO_64;
  return number >= TWO_64 ? number % TWO_64 : number;
}

const triggers = slotted<{ timestamp: number }>();

export class TimestampTrigger {
  constructor(...args: Array<unknown>) {
    if (args.length === 0) throw missingArguments("TimestampTrigger", 1, 0);
    triggers.slots.set(this, { timestamp: unsignedLongLong(args[0]) });
  }

  get timestamp(): number {
    return triggers.slot(this).timestamp;
  }
}
idl(TimestampTrigger);

const notifications = slotted<{
  record: NotificationRecord;
  trigger: TimestampTrigger | null;
  data: { value: unknown } | null;
  vibrate: ReadonlyArray<number>;
  actions: ReadonlyArray<Readonly<NotificationAction>>;
}>();

export class Notification extends EventTarget {
  static get permission(): NotificationPermission {
    return backends.current.permission();
  }

  static get maxActions(): number {
    return MAX_ACTIONS;
  }

  constructor(...args: Array<unknown>) {
    super();
    if (args.length === 0) throw missingArguments("Notification", 1, 0);
    const [token, record] = args;
    if (token !== INTERNAL || record == null)
      throw new TypeError(
        "Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.",
      );
    const value = record as NotificationRecord;
    notifications.slots.set(this, {
      record: value,
      trigger: null,
      data: null,
      vibrate: Object.freeze([...value.vibrate]),
      actions: Object.freeze(
        value.actions.map((action) => Object.freeze({ ...action })),
      ),
    });
  }

  get title(): string {
    return notifications.slot(this).record.title;
  }

  get dir(): string {
    return notifications.slot(this).record.dir;
  }

  get lang(): string {
    return notifications.slot(this).record.lang;
  }

  get body(): string {
    return notifications.slot(this).record.body;
  }

  get tag(): string {
    return notifications.slot(this).record.tag;
  }

  get icon(): string {
    return notifications.slot(this).record.icon;
  }

  get image(): string {
    return notifications.slot(this).record.image;
  }

  get badge(): string {
    return notifications.slot(this).record.badge;
  }

  get vibrate(): ReadonlyArray<number> {
    return notifications.slot(this).vibrate;
  }

  get timestamp(): number {
    return notifications.slot(this).record.timestamp;
  }

  get requireInteraction(): boolean {
    return notifications.slot(this).record.requireInteraction;
  }

  get silent(): boolean | null {
    return notifications.slot(this).record.silent;
  }

  get renotify(): boolean {
    return notifications.slot(this).record.renotify;
  }

  get showTrigger(): TimestampTrigger | null {
    const slot = notifications.slot(this);
    const { showTrigger } = slot.record;
    if (showTrigger == null) return null;
    slot.trigger ??= new TimestampTrigger(showTrigger);
    return slot.trigger;
  }

  get data(): unknown {
    const slot = notifications.slot(this);
    slot.data ??= { value: deserialize(slot.record.data) };
    return slot.data.value;
  }

  get actions(): ReadonlyArray<Readonly<NotificationAction>> {
    return notifications.slot(this).actions;
  }

  close(): void {
    backends.current.close(notifications.slot(this).record.id);
  }
}
withEventHandlers(Notification, ["click", "show", "error", "close"]);
idl(Notification);

export function notificationOf(record: NotificationRecord): Notification {
  return new Notification(INTERNAL, record);
}

function field(name: string, detail: string): TypeError {
  return new TypeError(
    `${SHOW}Failed to read the '${name}' property from 'NotificationOptions': ${detail}`,
  );
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, Symbol.iterator) === "function"
  );
}

function missingMember(name: string): TypeError {
  return field(
    "actions",
    `Failed to read the '${name}' property from 'NotificationAction': Required member is undefined.`,
  );
}

function urlOf(value: unknown, base: string): string {
  if (value === undefined) return "";
  const text = String(value);
  if (text === "") return "";
  return URL.canParse(text, base) ? new URL(text, base).href : "";
}

function vibrationOf(value: unknown): Array<number> {
  if (value === undefined) return [];
  const list = isIterable(value) ? [...value] : [value];
  return list.map((item) => Math.trunc(Number(item)) >>> 0);
}

function actionsOf(value: unknown, base: string): Array<NotificationAction> {
  if (value === undefined) return [];
  if (!isIterable(value))
    throw field(
      "actions",
      "The provided value cannot be converted to a sequence.",
    );
  const actions: Array<NotificationAction> = [];
  for (const item of value) {
    const entry = (item ?? {}) as Record<string, unknown>;
    if (entry.action === undefined) throw missingMember("action");
    const icon = urlOf(entry.icon, base);
    if (entry.title === undefined) throw missingMember("title");
    actions.push({
      action: String(entry.action),
      title: String(entry.title),
      icon,
    });
  }
  return actions;
}

export type NotificationDraft = Omit<
  NotificationRecord,
  "data" | "id" | "scope"
> & { data: unknown };

export function draftOf(args: Array<unknown>, base: string): NotificationDraft {
  if (args.length === 0)
    throw missingArguments(
      "ServiceWorkerRegistration",
      1,
      0,
      "showNotification",
    );
  const title = String(args[0]);
  const raw = args[1];
  if (raw != null && typeof raw !== "object" && typeof raw !== "function")
    throw new TypeError(
      `${SHOW}The provided value is not of type 'NotificationOptions'.`,
    );
  const options = (raw ?? {}) as Record<string, unknown>;
  const actions = actionsOf(options.actions, base);
  const badge = urlOf(options.badge, base);
  const body = options.body === undefined ? "" : String(options.body);
  const { data } = options;
  const dir = options.dir === undefined ? "auto" : String(options.dir);
  if (!DIRECTIONS.has(dir))
    throw field(
      "dir",
      `The provided value '${dir}' is not a valid enum value of type NotificationDirection.`,
    );
  const icon = urlOf(options.icon, base);
  const image = urlOf(options.image, base);
  const lang = options.lang === undefined ? "" : String(options.lang);
  const isRenotify = options.renotify === true;
  const isRequireInteraction = options.requireInteraction === true;
  const trigger = options.showTrigger;
  if (trigger !== undefined && !(trigger instanceof TimestampTrigger))
    throw field(
      "showTrigger",
      "Failed to convert value to 'TimestampTrigger'.",
    );
  const silent = options.silent == null ? null : Boolean(options.silent);
  const tag = options.tag === undefined ? "" : String(options.tag);
  const timestamp =
    options.timestamp === undefined
      ? Date.now()
      : Math.trunc(Number(options.timestamp));
  const vibrate = sanitizedVibration(vibrationOf(options.vibrate));
  return {
    title,
    dir,
    lang,
    body,
    tag,
    icon,
    image,
    badge,
    vibrate,
    timestamp,
    requireInteraction: isRequireInteraction,
    silent,
    renotify: isRenotify,
    showTrigger: trigger === undefined ? null : trigger.timestamp,
    data,
    actions: actions.slice(0, MAX_ACTIONS),
  };
}

export function checkDraft(
  draft: NotificationDraft,
  permission: NotificationPermission,
): Uint8Array<ArrayBuffer> {
  if (permission !== "granted")
    throw new TypeError(
      `${SHOW}No notification permission has been granted for this origin.`,
    );
  if (draft.renotify && draft.tag === "")
    throw new TypeError(
      `${SHOW}Notifications which set the renotify flag must specify a non-empty tag.`,
    );
  if (draft.silent === true && draft.vibrate.length > 0)
    throw new TypeError(
      `${SHOW}Silent notifications must not specify vibration patterns.`,
    );
  if (
    draft.showTrigger != null &&
    draft.showTrigger > Date.now() + MAX_TRIGGER_DELAY
  )
    throw new TypeError(
      `${SHOW}Notification trigger timestamp too far ahead in the future.`,
    );
  return serializeMessage(draft.data, [], SHOW, null, "storage").bytes;
}

export function noActiveWorker(): TypeError {
  return new TypeError(
    `${SHOW}No active registration available on the ServiceWorkerRegistration.`,
  );
}

export type StoredNotification = Omit<NotificationRecord, "data"> & {
  key: string;
  data: string;
};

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

export function storedNotification(
  scope: string,
  { shown: _shown, ...record }: NotificationToShow,
): StoredNotification {
  const id = crypto.randomUUID();
  const key = record.tag === "" ? id : `${scope}#${record.tag}`;
  return { ...record, id, scope, key, data: toBase64(record.data) };
}

export function storedRecord(stored: StoredNotification): NotificationRecord {
  const { key: _key, data, ...rest } = stored;
  return { ...rest, data: fromBase64(data) };
}

export function shownPictures({
  actions,
  badge,
  icon,
  image,
}: NotificationPictures): NotificationPictures {
  return {
    icon: shownImage(icon),
    image: shownImage(image),
    badge: shownImage(badge),
    actions: actions.map((action) => ({
      ...action,
      icon: shownImage(action.icon),
    })),
  };
}

export function notificationRequest(
  stored: StoredNotification,
  { actions, badge, icon, image }: NotificationPictures,
): NotificationRequest {
  return {
    id: stored.id,
    key: stored.key,
    title: stored.title,
    body: stored.body,
    isSilent: stored.silent === true,
    isRenotify: stored.renotify,
    icon,
    image,
    badge,
    vibrate: stored.vibrate,
    buttons: actions,
    timestamp: stored.timestamp,
    showAt: stored.showTrigger ?? 0,
    record: JSON.stringify(stored),
  };
}
