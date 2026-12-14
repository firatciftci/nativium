import type { NotificationRequest } from "./notifications.native.ts";
import { DOMException, missingArguments } from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { fromBase64 } from "./notification-objects.ts";

export type SubscriptionRecord = {
  endpoint: string;
  applicationServerKey: Uint8Array<ArrayBuffer>;
  p256dh: Uint8Array<ArrayBuffer>;
  auth: Uint8Array<ArrayBuffer>;
};

export type PushBackend = {
  subscribe: (
    scope: string,
    options: { userVisibleOnly: boolean; key: Uint8Array<ArrayBuffer> | null },
  ) => Promise<SubscriptionRecord>;
  getSubscription: (scope: string) => Promise<SubscriptionRecord | null>;
  unsubscribe: (scope: string) => Promise<boolean>;
  permissionState: (scope: string) => Promise<PermissionState>;
};

type ManagerSlot = {
  scope: string;
  backend: PushBackend;
  isActive: () => boolean;
};

const INTERNAL = Symbol("push");
const SUBSCRIBE = "Failed to execute 'subscribe' on 'PushManager': ";
const ENCODINGS = Object.freeze(["aes128gcm", "aesgcm"]);

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function copyBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (ArrayBuffer.isView(value))
    return new Uint8Array(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    );
  if (value instanceof ArrayBuffer)
    return new Uint8Array(new Uint8Array(value));
  return null;
}

function keyBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (value == null) return null;
  const copied = copyBytes(value);
  if (copied != null) return copied;
  const text = String(value);
  if (!/^[\w-]*$/.test(text) || text.length % 4 === 1)
    throw new DOMException(
      `${SUBSCRIBE}The provided applicationServerKey is not encoded as base64url without padding.`,
      "InvalidCharacterError",
    );
  const binary = atob(
    text.replaceAll("-", "+").replaceAll("_", "/") +
      "=".repeat((4 - (text.length % 4)) % 4),
  );
  return Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
}

function optionsOf(options: unknown): {
  userVisibleOnly: boolean;
  key: Uint8Array<ArrayBuffer> | null;
} {
  const source = options == null ? {} : new Object(options);
  const isUserVisibleOnly = Boolean(Reflect.get(source, "userVisibleOnly"));
  const key = keyBytes(Reflect.get(source, "applicationServerKey"));
  if (key != null && (key.length !== 65 || key[0] !== 4))
    throw new DOMException(
      `${SUBSCRIBE}The provided applicationServerKey is not valid.`,
      "InvalidAccessError",
    );
  return { userVisibleOnly: isUserVisibleOnly, key };
}

const optionSlots = slotted<{
  userVisibleOnly: boolean;
  applicationServerKey: ArrayBuffer | null;
}>();

export class PushSubscriptionOptions {
  constructor(token?: symbol, key?: Uint8Array | null) {
    if (token !== INTERNAL) throw illegalConstructor("PushSubscriptionOptions");
    optionSlots.slots.set(this, {
      userVisibleOnly: true,
      applicationServerKey: key == null ? null : new Uint8Array(key).buffer,
    });
  }

  get userVisibleOnly(): boolean {
    return optionSlots.slot(this).userVisibleOnly;
  }

  get applicationServerKey(): ArrayBuffer | null {
    return optionSlots.slot(this).applicationServerKey;
  }
}
idl(PushSubscriptionOptions);

const subscriptionSlots = slotted<{
  manager: ManagerSlot;
  record: SubscriptionRecord;
  options: PushSubscriptionOptions;
  keys: { p256dh: ArrayBuffer; auth: ArrayBuffer };
}>();

export class PushSubscription {
  constructor(
    token?: symbol,
    manager?: ManagerSlot,
    record?: SubscriptionRecord,
  ) {
    if (token !== INTERNAL || manager == null || record == null)
      throw illegalConstructor("PushSubscription");
    subscriptionSlots.slots.set(this, {
      manager,
      record,
      options: new PushSubscriptionOptions(
        INTERNAL,
        record.applicationServerKey,
      ),
      keys: {
        p256dh: new Uint8Array(record.p256dh).buffer,
        auth: new Uint8Array(record.auth).buffer,
      },
    });
  }

  get endpoint(): string {
    return subscriptionSlots.slot(this).record.endpoint;
  }

  get expirationTime(): number | null {
    subscriptionSlots.slot(this);
    return null;
  }

  get options(): PushSubscriptionOptions {
    return subscriptionSlots.slot(this).options;
  }

  getKey(name: unknown): ArrayBuffer | null {
    const { keys } = subscriptionSlots.slot(this);
    if (arguments.length === 0)
      throw missingArguments("PushSubscription", 1, 0, "getKey");
    const text = String(name);
    if (text !== "p256dh" && text !== "auth")
      throw new TypeError(
        `Failed to execute 'getKey' on 'PushSubscription': The provided value '${text}' is not a valid enum value of type PushEncryptionKeyName.`,
      );
    return keys[text];
  }

  async unsubscribe(): Promise<boolean> {
    const { manager } = subscriptionSlots.slot(this);
    return manager.backend.unsubscribe(manager.scope);
  }

  toJSON(): {
    endpoint: string;
    expirationTime: null;
    keys: { p256dh: string; auth: string };
  } {
    const { record } = subscriptionSlots.slot(this);
    return {
      endpoint: record.endpoint,
      expirationTime: null,
      keys: { p256dh: base64url(record.p256dh), auth: base64url(record.auth) },
    };
  }
}
idl(PushSubscription);

const managerSlots = slotted<ManagerSlot>();

export class PushManager {
  static get supportedContentEncodings(): ReadonlyArray<string> {
    return ENCODINGS;
  }

  constructor(token?: symbol, slot?: ManagerSlot) {
    if (token !== INTERNAL || slot == null)
      throw illegalConstructor("PushManager");
    managerSlots.slots.set(this, slot);
  }

  async subscribe(options: unknown = {}): Promise<PushSubscription> {
    const slot = managerSlots.slot(this);
    if (!slot.isActive())
      throw new DOMException(
        `${SUBSCRIBE}Subscription failed - no active Service Worker`,
        "AbortError",
      );
    const record = await slot.backend.subscribe(slot.scope, optionsOf(options));
    return new PushSubscription(INTERNAL, slot, record);
  }

  async getSubscription(): Promise<PushSubscription | null> {
    const slot = managerSlots.slot(this);
    const record = await slot.backend.getSubscription(slot.scope);
    return record == null ? null : new PushSubscription(INTERNAL, slot, record);
  }

  async permissionState(options: unknown = {}): Promise<PermissionState> {
    const slot = managerSlots.slot(this);
    const source = options == null ? {} : new Object(options);
    const isVisibleOnly = Boolean(Reflect.get(source, "userVisibleOnly"));
    if (!isVisibleOnly)
      throw new DOMException(
        "Push subscriptions that don't enable userVisibleOnly are not supported.",
        "NotSupportedError",
      );
    return slot.backend.permissionState(slot.scope);
  }
}
idl(PushManager);

export function createPushManager(
  scope: string,
  backend: PushBackend,
  isActive: () => boolean,
): PushManager {
  return new PushManager(INTERNAL, { scope, backend, isActive });
}

function dataBytes(value: unknown): Uint8Array<ArrayBuffer> {
  const copied = copyBytes(value);
  if (copied != null) return copied;
  return new TextEncoder().encode(String(value));
}

const dataSlots = slotted<{ bytes: Uint8Array<ArrayBuffer> }>();

export class PushMessageData {
  constructor(token?: symbol, bytes?: Uint8Array<ArrayBuffer>) {
    if (token !== INTERNAL || bytes == null)
      throw illegalConstructor("PushMessageData");
    dataSlots.slots.set(this, { bytes });
  }

  arrayBuffer(): ArrayBuffer {
    return new Uint8Array(dataSlots.slot(this).bytes).buffer;
  }

  blob(): Blob {
    return new Blob([new Uint8Array(dataSlots.slot(this).bytes)]);
  }

  bytes(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(dataSlots.slot(this).bytes);
  }

  json(): unknown {
    const text = this.text();
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new SyntaxError(
        `Failed to execute 'json' on 'PushMessageData': ${(error as Error).message}`,
      );
    }
  }

  text(): string {
    return new TextDecoder().decode(dataSlots.slot(this).bytes);
  }
}
idl(PushMessageData);

export function pushData(value: unknown): PushMessageData | null {
  return value == null ? null : new PushMessageData(INTERNAL, dataBytes(value));
}

export type StoredSubscription = {
  id: string;
  scope: string;
  endpoint: string;
  key: string;
  p256dh: string;
  auth: string;
  privateKey: JsonWebKey;
};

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
  stored: StoredSubscription,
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

export const FORCED_TAG = "user_visible_auto_notification";
export const GENERIC_BODY = "This site has been updated in the background.";

export type PushBudget = {
  awarded: number | null;
  chunks: Array<{ amount: number; expires: number }>;
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BUDGET_DAYS = 4;
const HOURLY_BUDGET = 12 / 24;
const SILENT_COST = 2;

export function spendBudget(
  budget: PushBudget,
  now: number,
): { isAllowed: boolean; budget: PushBudget } {
  const chunks = budget.chunks.filter((chunk) => chunk.expires > now);
  let { awarded } = budget;
  const elapsed = awarded == null ? BUDGET_DAYS * DAY : now - awarded;
  const hours = Math.floor(
    (Math.floor(elapsed / DAY) > BUDGET_DAYS ? BUDGET_DAYS * DAY : elapsed) /
      HOUR,
  );
  if (hours >= 1) {
    chunks.push({
      amount: hours * HOURLY_BUDGET,
      expires: now + BUDGET_DAYS * DAY,
    });
    awarded = now;
  }
  let total = 0;
  for (const chunk of chunks) total += chunk.amount;
  if (total < SILENT_COST)
    return { isAllowed: false, budget: { awarded, chunks } };
  let bill = SILENT_COST;
  const left: Array<{ amount: number; expires: number }> = [];
  for (const chunk of chunks) {
    const spent = Math.min(bill, chunk.amount);
    bill -= spent;
    if (chunk.amount > spent)
      left.push({ amount: chunk.amount - spent, expires: chunk.expires });
  }
  return { isAllowed: true, budget: { awarded, chunks: left } };
}

export function genericTitle(origin: string): string {
  return URL.canParse(origin) && /^https?:$/u.test(new URL(origin).protocol)
    ? new URL(origin).host
    : origin;
}

export type VisibilityHost = {
  shownCount: () => Promise<number>;
  loadBudget: () => PushBudget | null;
  saveBudget: (budget: PushBudget) => void;
  show: (request: NotificationRequest) => Promise<void>;
  close: (key: string) => void;
};

export async function enforceUserVisible(
  host: VisibilityHost,
  scope: string,
  origin: string,
  now = Date.now(),
): Promise<void> {
  const count = await host.shownCount();
  const key = `${scope}#${FORCED_TAG}`;
  if (count >= 2) host.close(key);
  if (count > 0) return;
  const spent = spendBudget(
    host.loadBudget() ?? { awarded: null, chunks: [] },
    now,
  );
  host.saveBudget(spent.budget);
  if (spent.isAllowed) return;
  await host.show({
    id: crypto.randomUUID(),
    key,
    title: genericTitle(origin),
    body: GENERIC_BODY,
    isSilent: true,
    isRenotify: false,
    icon: "",
    image: "",
    badge: "",
    vibrate: [],
    buttons: [],
    timestamp: now,
    showAt: 0,
    record: "",
  });
}
