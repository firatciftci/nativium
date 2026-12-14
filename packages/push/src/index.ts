import type { KeyObject } from "node:crypto";
import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import { connect } from "node:http2";

export type PushSubscriptionJSON = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type VapidDetails = {
  subject: string;
  publicKey: string;
  privateKey: string;
};

export type ApnsCredentials = {
  keyId: string;
  teamId: string;
  privateKey: string;
  origin?: string;
};

export type FcmCredentials = {
  clientEmail: string;
  privateKey: string;
  tokenURL?: string;
  origin?: string;
};

export type Urgency = "very-low" | "low" | "normal" | "high";

export type PushOptions = {
  vapidDetails?: VapidDetails;
  apns?: ApnsCredentials;
  fcm?: FcmCredentials;
  TTL?: number;
  urgency?: Urgency;
  topic?: string;
  timeout?: number;
};

export type SendResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

export class WebPushError extends Error {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly endpoint: string;

  constructor(
    message: string,
    statusCode: number,
    headers: Record<string, string>,
    body: string,
    endpoint: string,
  ) {
    super(message);
    this.name = "WebPushError";
    this.statusCode = statusCode;
    this.headers = headers;
    this.body = body;
    this.endpoint = endpoint;
  }
}

const DEFAULT_TTL = 2_419_200;
const RECORD_SIZE = 4096;
const URGENCIES = new Set<string>(["very-low", "low", "normal", "high"]);
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FALLBACK_BODY = "This site has been updated in the background.";

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function decoded(text: string): Buffer {
  return Buffer.from(text, "base64url");
}

export function encrypt(
  subscription: PushSubscriptionJSON,
  payload: string | Uint8Array,
): Buffer {
  const receiver = decoded(subscription.keys.p256dh);
  if (receiver.length !== 65)
    throw new Error("the subscription p256dh key must be 65 bytes long");
  const auth = decoded(subscription.keys.auth);
  if (auth.length < 16)
    throw new Error(
      "the subscription auth secret must be at least 16 bytes long",
    );
  const plaintext =
    typeof payload === "string" ? new TextEncoder().encode(payload) : payload;
  if (plaintext.length > RECORD_SIZE - 103)
    throw new Error("the payload is too large for one Web Push record");
  const ecdh = createECDH("prime256v1");
  const sender = ecdh.generateKeys();
  const secret = ecdh.computeSecret(receiver);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    receiver,
    sender,
  ]);
  const ikm = Buffer.from(hkdfSync("sha256", secret, auth, info, 32));
  const salt = randomBytes(16);
  const key = Buffer.from(
    hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12),
  );
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = sender.length;
  return Buffer.concat([header, sender, sealed]);
}

function jwt(
  header: Record<string, string>,
  claims: Record<string, string | number>,
  key: KeyObject,
): string {
  const input = `${base64url(Buffer.from(JSON.stringify(header)))}.${base64url(Buffer.from(JSON.stringify(claims)))}`;
  const signature = sign(
    "sha256",
    Buffer.from(input),
    header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key,
  );
  return `${input}.${base64url(signature)}`;
}

function vapidKey(details: VapidDetails): KeyObject {
  const publicKey = decoded(details.publicKey);
  if (publicKey.length !== 65)
    throw new Error("the VAPID public key must be 65 bytes long");
  const privateKey = decoded(details.privateKey);
  if (privateKey.length !== 32)
    throw new Error("the VAPID private key must be 32 bytes long");
  return createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64url(publicKey.subarray(1, 33)),
      y: base64url(publicKey.subarray(33)),
      d: base64url(privateKey),
    },
  });
}

export function generateVAPIDKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = privateKey.export({ format: "jwk" });
  const point = publicKey.export({ format: "der", type: "spki" }).subarray(-65);
  return { publicKey: base64url(point), privateKey: jwk.d ?? "" };
}

function seconds(): number {
  return Math.floor(Date.now() / 1000);
}

function checked(options: PushOptions): { ttl: number; urgency: Urgency } {
  const ttl = options.TTL ?? DEFAULT_TTL;
  if (!Number.isSafeInteger(ttl) || ttl < 0)
    throw new Error("TTL must be a whole number of seconds, at least 0");
  const urgency = options.urgency ?? "normal";
  if (!URGENCIES.has(urgency))
    throw new Error("urgency must be very-low, low, normal, or high");
  if (options.topic != null && !/^[\w-]{1,32}$/.test(options.topic))
    throw new Error("topic must be at most 32 URL-safe Base64 characters");
  return { ttl, urgency };
}

function headersOf(
  entries: Iterable<[string, string]>,
): Record<string, string> {
  const result: Record<string, string> = Object.fromEntries(entries);
  return result;
}

function settled(result: SendResult, endpoint: string): SendResult {
  if (result.statusCode < 200 || result.statusCode > 299)
    throw new WebPushError(
      "Received unexpected response code",
      result.statusCode,
      result.headers,
      result.body,
      endpoint,
    );
  return result;
}

async function fetched(
  url: string,
  init: RequestInit,
  timeout: number | undefined,
): Promise<SendResult> {
  const response = await fetch(url, {
    ...init,
    signal: timeout == null ? null : AbortSignal.timeout(timeout),
  });
  return {
    statusCode: response.status,
    headers: headersOf(response.headers),
    body: await response.text(),
  };
}

async function sendWebPush(
  subscription: PushSubscriptionJSON,
  body: Buffer | null,
  options: PushOptions,
): Promise<SendResult> {
  const { ttl, urgency } = checked(options);
  const headers: Record<string, string> = {
    TTL: String(ttl),
    Urgency: urgency,
  };
  if (options.topic != null) headers.Topic = options.topic;
  if (body != null) {
    headers["Content-Encoding"] = "aes128gcm";
    headers["Content-Type"] = "application/octet-stream";
  }
  const details = options.vapidDetails;
  if (details != null) {
    const token = jwt(
      { typ: "JWT", alg: "ES256" },
      {
        aud: new URL(subscription.endpoint).origin,
        exp: seconds() + 12 * 60 * 60,
        sub: details.subject,
      },
      vapidKey(details),
    );
    headers.Authorization = `vapid t=${token}, k=${details.publicKey}`;
  }
  return fetched(
    subscription.endpoint,
    { method: "POST", headers, body: new Uint8Array(body ?? []) },
    options.timeout,
  );
}

const apnsTokens = new Map<string, { token: string; issued: number }>();

function apnsToken(credentials: ApnsCredentials): string {
  const id = `${credentials.teamId}:${credentials.keyId}`;
  const cached = apnsTokens.get(id);
  const now = seconds();
  if (cached != null && now - cached.issued < 50 * 60) return cached.token;
  const token = jwt(
    { alg: "ES256", kid: credentials.keyId },
    { iss: credentials.teamId, iat: now },
    createPrivateKey(credentials.privateKey),
  );
  apnsTokens.set(id, { token, issued: now });
  return token;
}

function apnsPayload(id: string, body: Buffer | null): string {
  return JSON.stringify({
    aps: { alert: { body: FALLBACK_BODY }, "mutable-content": 1 },
    nativium: { subscription: id, payload: body?.toString("base64") ?? "" },
  });
}

async function sendApns(
  endpoint: URL,
  body: Buffer | null,
  options: PushOptions,
): Promise<SendResult> {
  const credentials = options.apns;
  if (credentials == null)
    throw new Error("sending to an apns: endpoint needs apns credentials");
  const { ttl, urgency } = checked(options);
  const origin =
    credentials.origin ??
    (endpoint.searchParams.get("environment") === "development"
      ? "https://api.sandbox.push.apple.com"
      : "https://api.push.apple.com");
  const headers: Record<string, string> = {
    ":method": "POST",
    ":path": `/3/device/${endpoint.pathname}`,
    authorization: `bearer ${apnsToken(credentials)}`,
    "apns-topic": endpoint.searchParams.get("topic") ?? "",
    "apns-push-type": "alert",
    "apns-priority": urgency === "high" || urgency === "normal" ? "10" : "5",
    "apns-expiration": String(ttl === 0 ? 0 : seconds() + ttl),
    "content-type": "application/json",
  };
  if (options.topic != null) headers["apns-collapse-id"] = options.topic;
  const payload = apnsPayload(
    endpoint.searchParams.get("subscription") ?? "",
    body,
  );
  const session = connect(origin);
  try {
    return await new Promise<SendResult>((resolve, reject) => {
      session.once("error", reject);
      const stream = session.request(headers);
      if (options.timeout != null)
        stream.setTimeout(options.timeout, () => {
          stream.close();
          reject(new Error("the APNs request timed out"));
        });
      const chunks: Array<Buffer> = [];
      let status = 0;
      let received: Record<string, string> = {};
      stream.on("response", (response) => {
        status = Number(response[":status"] ?? 0);
        const entries: Array<[string, string]> = [];
        for (const [name, value] of Object.entries(response))
          if (value != null && !name.startsWith(":"))
            entries.push([name, String(value)]);
        received = headersOf(entries);
      });
      stream.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      stream.on("end", () => {
        resolve({
          statusCode: status,
          headers: received,
          body: Buffer.concat(chunks).toString(),
        });
      });
      stream.on("error", reject);
      stream.end(payload);
    });
  } finally {
    session.close();
  }
}

const fcmTokens = new Map<string, { token: string; expires: number }>();

async function fcmToken(
  credentials: FcmCredentials,
  timeout: number | undefined,
): Promise<string> {
  const tokenURL =
    credentials.tokenURL ?? "https://oauth2.googleapis.com/token";
  const id = `${credentials.clientEmail}@${tokenURL}`;
  const cached = fcmTokens.get(id);
  const now = seconds();
  if (cached != null && cached.expires - 60 > now) return cached.token;
  const assertion = jwt(
    { alg: "RS256", typ: "JWT" },
    {
      iss: credentials.clientEmail,
      scope: FCM_SCOPE,
      aud: tokenURL,
      iat: now,
      exp: now + 3600,
    },
    createPrivateKey(credentials.privateKey),
  );
  const result = settled(
    await fetched(
      tokenURL,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
      },
      timeout,
    ),
    tokenURL,
  );
  const granted = JSON.parse(result.body) as {
    access_token: string;
    expires_in: number;
  };
  fcmTokens.set(id, {
    token: granted.access_token,
    expires: now + granted.expires_in,
  });
  return granted.access_token;
}

async function sendFcm(
  endpoint: URL,
  body: Buffer | null,
  options: PushOptions,
): Promise<SendResult> {
  const credentials = options.fcm;
  if (credentials == null)
    throw new Error("sending to an fcm: endpoint needs fcm credentials");
  const { ttl, urgency } = checked(options);
  const project = endpoint.searchParams.get("project") ?? "";
  const android: Record<string, string> = {
    priority: urgency === "high" ? "high" : "normal",
    ttl: `${ttl}s`,
  };
  if (options.topic != null) android.collapse_key = options.topic;
  const message = {
    fid: endpoint.pathname,
    data: {
      subscription: endpoint.searchParams.get("subscription") ?? "",
      payload: body?.toString("base64") ?? "",
    },
    android,
  };
  const origin = credentials.origin ?? "https://fcm.googleapis.com";
  return fetched(
    `${origin}/v1/projects/${encodeURIComponent(project)}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await fcmToken(credentials, options.timeout)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
    },
    options.timeout,
  );
}

export async function sendNotification(
  subscription: PushSubscriptionJSON,
  payload: string | Uint8Array | null = null,
  options: PushOptions = {},
): Promise<SendResult> {
  const body = payload == null ? null : encrypt(subscription, payload);
  const endpoint = new URL(subscription.endpoint);
  if (endpoint.protocol === "apns:")
    return settled(
      await sendApns(endpoint, body, options),
      subscription.endpoint,
    );
  if (endpoint.protocol === "fcm:")
    return settled(
      await sendFcm(endpoint, body, options),
      subscription.endpoint,
    );
  if (endpoint.protocol !== "https:")
    throw new Error("the subscription endpoint must be https:, apns:, or fcm:");
  return settled(
    await sendWebPush(subscription, body, options),
    subscription.endpoint,
  );
}
