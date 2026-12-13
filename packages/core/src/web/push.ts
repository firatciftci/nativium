import type { HostStorage } from "#host";
import { nativeHost } from "#connection";
import { useFamily } from "#native/linked";
import type { SubscriptionRecord } from "./push-objects.ts";
import type { PushDelivery } from "./push.native.ts";
import { DOMException } from "./events.ts";
import {
  fromBase64,
  notificationPermission,
  requestNotificationPermission,
  toBase64,
} from "./notifications.ts";
import Native from "./push.native.ts";

type Stored = {
  id: string;
  scope: string;
  endpoint: string;
  key: string;
  p256dh: string;
  auth: string;
  privateKey: JsonWebKey;
};
type Deliver = (
  scope: string,
  data: Uint8Array<ArrayBuffer> | null,
) => Promise<void>;

const STORE_KEY = "nativium:push";
const FAILED = "Registration failed - ";
const VISIBLE_ONLY =
  "Chrome currently only supports the Push API for subscriptions that will result in user-visible messages. You can indicate this by calling pushManager.subscribe({userVisibleOnly: true}) instead. See https://goo.gl/yqv4Q4 for more details.";

const state: { subscriptions: Array<Stored> | null; deliver: Deliver | null } =
  { subscriptions: null, deliver: null };

function store(): HostStorage | null {
  return nativeHost()?.cache ?? null;
}

function subscriptions(): Array<Stored> {
  if (state.subscriptions != null) return state.subscriptions;
  let loaded: Array<Stored> = [];
  try {
    const text = store()?.load();
    const all = JSON.parse(text == null || text === "" ? "{}" : text) as Record<
      string,
      string
    >;
    loaded = JSON.parse(all[STORE_KEY] ?? "[]") as Array<Stored>;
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

async function derive(
  ikm: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bits: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt, info },
      key,
      bits,
    ),
  );
}

function joined(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function decryptPush(
  stored: { p256dh: string; auth: string; privateKey: JsonWebKey },
  body: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const text = new TextEncoder();
  const salt = body.slice(0, 16);
  const idLength = body[20] ?? 0;
  const senderKey = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    stored.privateKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const sender = await crypto.subtle.importKey(
    "raw",
    senderKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: sender },
      privateKey,
      256,
    ),
  );
  const ikm = await derive(
    secret,
    fromBase64(stored.auth),
    joined(
      text.encode("WebPush: info\0"),
      fromBase64(stored.p256dh),
      senderKey,
    ),
    256,
  );
  const cek = await derive(
    ikm,
    salt,
    text.encode("Content-Encoding: aes128gcm\0"),
    128,
  );
  const nonce = await derive(
    ikm,
    salt,
    text.encode("Content-Encoding: nonce\0"),
    96,
  );
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "decrypt",
  ]);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce },
      key,
      ciphertext,
    ),
  );
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  return padded.slice(0, end);
}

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
  } catch (error) {
    reportError(error);
  } finally {
    Native.finish(delivery.id);
  }
}

export function listenToPush(deliver: Deliver): void {
  if (state.deliver != null || !Native.supported) return;
  state.deliver = deliver;
  Native.on("received", (delivery) => {
    void received(delivery);
  });
}
