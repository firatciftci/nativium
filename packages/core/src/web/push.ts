import type { HostStorage } from "#host";
import { nativeHost } from "#connection";
import { useFamily } from "#native/linked";
import type {
  PushBudget,
  StoredSubscription,
  SubscriptionRecord,
  VisibilityHost,
} from "./push-objects.ts";
import type { PushDelivery } from "./push.native.ts";
import { DOMException } from "./events.ts";
import { fromBase64, toBase64 } from "./notification-objects.ts";
import Notifications from "./notifications.native.ts";
import {
  notificationPermission,
  requestNotificationPermission,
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
const VISIBLE_ONLY =
  "Chrome currently only supports the Push API for subscriptions that will result in user-visible messages. You can indicate this by calling pushManager.subscribe({userVisibleOnly: true}) instead. See https://goo.gl/yqv4Q4 for more details.";

const state: {
  subscriptions: Array<Stored> | null;
  deliver: Deliver | null;
  budget: PushBudget | null;
} = { subscriptions: null, deliver: null, budget: null };

function store(): HostStorage | null {
  return nativeHost()?.cache ?? null;
}

function storedValue(key: string): string | null {
  try {
    const text = store()?.load();
    const all = JSON.parse(text == null || text === "" ? "{}" : text) as Record<
      string,
      string
    >;
    return all[key] ?? null;
  } catch {
    return null;
  }
}

function subscriptions(): Array<Stored> {
  if (state.subscriptions != null) return state.subscriptions;
  let loaded: Array<Stored> = [];
  try {
    loaded = JSON.parse(storedValue(STORE_KEY) ?? "[]") as Array<Stored>;
  } catch {}
  state.subscriptions = loaded;
  return loaded;
}

function persist(): void {
  const list = subscriptions();
  store()?.set(STORE_KEY, list.length === 0 ? null : JSON.stringify(list));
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
  const existing = subscriptions().find((item) => item.scope === scope);
  if (existing != null) {
    if (existing.key === encodedKey) return recordOf(existing);
    throw new DOMException(
      `${FAILED}A subscription with a different applicationServerKey (or gcm_sender_id) already exists; to change the applicationServerKey, unsubscribe then resubscribe.`,
      "InvalidStateError",
    );
  }
  useFamily("push");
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
  const stored: Stored = {
    id,
    scope,
    endpoint: `${base}${base.includes("?") ? "&" : "?"}subscription=${id}`,
    key: encodedKey,
    p256dh: toBase64(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
    auth: toBase64(crypto.getRandomValues(new Uint8Array(16))),
    privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
  subscriptions().push(stored);
  persist();
  return recordOf(stored);
}

export async function pushSubscription(
  scope: string,
): Promise<SubscriptionRecord | null> {
  const stored = subscriptions().find((item) => item.scope === scope);
  return stored == null ? null : recordOf(stored);
}

export async function isUnsubscribed(scope: string): Promise<boolean> {
  const list = subscriptions();
  const index = list.findIndex((item) => item.scope === scope);
  if (index === -1) return false;
  list.splice(index, 1);
  persist();
  if (list.length === 0 && Native.supported)
    try {
      await Native.unregister();
    } catch {}
  return true;
}

export async function pushPermission(): Promise<PermissionState> {
  const permission = notificationPermission();
  return permission === "default" ? "prompt" : permission;
}

export function forgetPush(scope: string): void {
  void isUnsubscribed(scope);
}

const visibilityHost: VisibilityHost = {
  shownCount: async () => {
    const shown = await Notifications.displayed();
    return shown.length;
  },
  loadBudget: () => {
    if (store() == null) return state.budget;
    const text = storedValue(BUDGET_KEY);
    return text == null ? null : (JSON.parse(text) as PushBudget);
  },
  saveBudget: (budget) => {
    state.budget = budget;
    store()?.set(BUDGET_KEY, JSON.stringify(budget));
  },
  show: async (request) => Notifications.show(request),
  close: (key) => {
    Notifications.close([key]);
  },
};

async function received(delivery: PushDelivery): Promise<void> {
  const list = subscriptions();
  const stored =
    list.find((item) => item.id === delivery.subscription) ??
    (list.length === 1 ? list[0] : undefined);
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
  state.subscriptions = null;
  if (!Native.supported || state.deliver != null) return;
  state.deliver = deliver;
  Native.on("received", (delivery) => {
    void received(delivery);
  });
}
