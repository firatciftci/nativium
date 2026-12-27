import { nativeHost } from "#connection";
import { useFamily } from "#native/linked";
import type {
  PushBudget,
  StoredSubscription,
  SubscriptionRecord,
  VisibilityHost,
} from "./push-objects.ts";
import type { PushDelivery } from "./push.native.ts";
import { EngineRecords, pageRecords } from "./engine-records.ts";
import { DOMException } from "./events.ts";
import { fromBase64, toBase64 } from "./notification-objects.ts";
import Notifications from "./notifications.native.ts";
import {
  closeInTurn,
  notificationPermission,
  requestNotificationPermission,
  showInTurn,
} from "./notifications.ts";
import { decryptPush, enforceUserVisible } from "./push-objects.ts";
import Native from "./push.native.ts";

type Stored = StoredSubscription;
type Deliver = (
  scope: string,
  data: Uint8Array<ArrayBuffer> | null,
) => Promise<void>;

const STORE_KEY = "nativium:push";
const BUDGET_KEY = "nativium:push-budget";
const FAILED = "Registration failed - ";
const UNREGISTER_FAILED = "Unregistration failed - ";
const VISIBLE_ONLY =
  "Chrome currently only supports the Push API for subscriptions that will result in user-visible messages. You can indicate this by calling pushManager.subscribe({userVisibleOnly: true}) instead. See https://goo.gl/yqv4Q4 for more details.";

const budgets = pageRecords(BUDGET_KEY);
const records = new EngineRecords<Array<Stored>>(
  pageRecords(STORE_KEY),
  (text) => JSON.parse(text ?? "[]") as Array<Stored>,
  (list) => (list.length === 0 ? null : JSON.stringify(list)),
);
const state: {
  deliver: Deliver | null;
  budget: PushBudget | null;
  subscribing: number;
  unregistering: Promise<void> | null;
} = { deliver: null, budget: null, subscribing: 0, unregistering: null };

function storageError(prefix: string): DOMException {
  return new DOMException(`${prefix}storage error`, "AbortError");
}

function recordOf(stored: Stored): SubscriptionRecord {
  return {
    endpoint: stored.endpoint,
    applicationServerKey: fromBase64(stored.key),
    p256dh: fromBase64(stored.p256dh),
    auth: fromBase64(stored.auth),
  };
}

function denied(): DOMException {
  return new DOMException(`${FAILED}permission denied`, "NotAllowedError");
}

export async function subscribePush(
  scope: string,
  {
    userVisibleOnly,
    key,
  }: { userVisibleOnly: boolean; key: Uint8Array<ArrayBuffer> | null },
  isWindow: boolean,
  isRegistered: () => boolean,
): Promise<SubscriptionRecord> {
  if (key == null)
    throw new DOMException(
      `${FAILED}missing applicationServerKey, and ${isWindow ? "manifest empty or missing" : "gcm_sender_id not found in manifest"}`,
      "AbortError",
    );
  if (!userVisibleOnly) {
    console.warn(VISIBLE_ONLY);
    throw denied();
  }
  const permission =
    isWindow && notificationPermission() === "default"
      ? await requestNotificationPermission()
      : notificationPermission();
  if (permission !== "granted") throw denied();
  const encodedKey = toBase64(key);
  const inScope = (list: Array<Stored>): Stored | undefined =>
    list.find((item) => item.scope === scope);
  const existing = inScope(records.read(() => storageError(FAILED)));
  if (existing != null) return sameKey(existing, encodedKey);
  useFamily("push");
  state.subscribing += 1;
  try {
    const stored = await subscription(scope, encodedKey);
    const kept = records.changeOrThrow(
      (list) => {
        if (!isRegistered()) return null;
        const earlier = inScope(list);
        if (earlier == null) list.push(stored);
        return earlier ?? stored;
      },
      () => storageError(FAILED),
    );
    if (kept == null) throw storageError(FAILED);
    return sameKey(kept, encodedKey);
  } finally {
    state.subscribing -= 1;
    void unregisterUnused();
  }
}

function sameKey(stored: Stored, key: string): SubscriptionRecord {
  if (stored.key === key) return recordOf(stored);
  throw new DOMException(
    `${FAILED}A subscription with a different applicationServerKey (or gcm_sender_id) already exists; to change the applicationServerKey, unsubscribe then resubscribe.`,
    "InvalidStateError",
  );
}

async function subscription(scope: string, key: string): Promise<Stored> {
  await state.unregistering;
  let base: string;
  try {
    base = await Native.register();
  } catch {
    throw new DOMException(`${FAILED}push service not available`, "AbortError");
  }
  const id = crypto.randomUUID();
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  return {
    id,
    scope,
    endpoint: `${base}${base.includes("?") ? "&" : "?"}subscription=${id}`,
    key,
    p256dh: toBase64(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
    auth: toBase64(crypto.getRandomValues(new Uint8Array(16))),
    privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
}

async function unregister(): Promise<void> {
  try {
    await Native.unregister();
  } catch {}
  state.unregistering = null;
}

async function unregisterUnused(): Promise<void> {
  if (
    !Native.supported ||
    state.subscribing > 0 ||
    records.current()?.length !== 0
  )
    return;
  state.unregistering ??= unregister();
  await state.unregistering;
}

function isRemoved(list: Array<Stored>, scope: string): boolean {
  const index = list.findIndex((item) => item.scope === scope);
  if (index !== -1) list.splice(index, 1);
  return index !== -1;
}

export async function pushSubscription(
  scope: string,
): Promise<SubscriptionRecord | null> {
  const stored = records.current()?.find((item) => item.scope === scope);
  return stored == null ? null : recordOf(stored);
}

export async function isUnsubscribed(scope: string): Promise<boolean> {
  const isFound = records.changeOrThrow(
    (list) => isRemoved(list, scope),
    () => storageError(UNREGISTER_FAILED),
  );
  if (isFound) await unregisterUnused();
  return isFound;
}

export async function pushPermission(): Promise<PermissionState> {
  const permission = notificationPermission();
  return permission === "default" ? "prompt" : permission;
}

export function forgetPush(scope: string): void {
  const forgotten = records.change((list) => isRemoved(list, scope));
  if (forgotten?.result === true) void unregisterUnused();
}

const visibilityHost: VisibilityHost = {
  shownCount: async () => {
    const shown = await Notifications.displayed();
    return shown.length;
  },
  loadBudget: () => {
    if (nativeHost()?.cache == null) return state.budget;
    const text = budgets.load();
    return text == null ? null : (JSON.parse(text) as PushBudget);
  },
  saveBudget: (budget) => {
    state.budget = budget;
    nativeHost()?.cache?.set(BUDGET_KEY, JSON.stringify(budget));
  },
  show: showInTurn,
  close: (key) => {
    closeInTurn([key]);
  },
};

async function received(delivery: PushDelivery): Promise<void> {
  const stored = records
    .current()
    ?.find((item) => item.id === delivery.subscription);
  try {
    if (stored == null) return;
    const body = delivery.payload === "" ? null : fromBase64(delivery.payload);
    const data = body == null ? null : await decryptPush(stored, body);
    await state.deliver?.(stored.scope, data);
    if (document.visibilityState !== "visible")
      await enforceUserVisible(visibilityHost, stored.scope, location.origin);
  } catch (error) {
    reportError(error);
  } finally {
    Native.finish(delivery.id);
  }
}

export function listenToPush(deliver: Deliver): void {
  records.reset();
  if (!Native.supported || state.deliver != null) return;
  state.deliver = deliver;
  Native.on("received", (delivery) => {
    void received(delivery);
  });
}
