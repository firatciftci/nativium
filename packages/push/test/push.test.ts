import type { Http2ServerRequest, IncomingHttpHeaders } from "node:http2";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import { createServer } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { afterEach, expect, it, vi } from "vitest";
import {
  generateVAPIDKeys,
  sendNotification,
  WebPushError,
} from "@nativium/push";

type Seen = { headers: IncomingHttpHeaders; path: string; body: Buffer };

const servers: Array<{ close: () => void }> = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

function receiver(): {
  keys: { p256dh: string; auth: string };
  open: (body: Buffer) => string;
} {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    keys: {
      p256dh: publicKey.toString("base64url"),
      auth: auth.toString("base64url"),
    },
    open: (body) => {
      const salt = body.subarray(0, 16);
      const length = body[20] ?? 0;
      const sender = body.subarray(21, 21 + length);
      const sealed = body.subarray(21 + length);
      const secret = ecdh.computeSecret(sender);
      const info = Buffer.concat([
        Buffer.from("WebPush: info\0"),
        publicKey,
        sender,
      ]);
      const ikm = Buffer.from(hkdfSync("sha256", secret, auth, info, 32));
      const key = Buffer.from(
        hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16),
      );
      const nonce = Buffer.from(
        hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12),
      );
      const decipher = createDecipheriv("aes-128-gcm", key, nonce);
      decipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([
        decipher.update(sealed.subarray(0, -16)),
        decipher.final(),
      ]);
      return plain.subarray(0, plain.lastIndexOf(2)).toString();
    },
  };
}

function claims(
  token: string,
  key: string | Buffer,
  algorithm: "ES256" | "RS256",
): Record<string, unknown> {
  const [header = "", payload = "", signature = ""] = token.split(".", 3);
  const publicKey = createPublicKey(
    typeof key === "string"
      ? key
      : {
          format: "jwk",
          key: {
            kty: "EC",
            crv: "P-256",
            x: key.subarray(1, 33).toString("base64url"),
            y: key.subarray(33).toString("base64url"),
          },
        },
  );
  const signed = Buffer.from(`${header}.${payload}`);
  const raw = Buffer.from(signature, "base64url");
  const isValid = verify(
    "sha256",
    signed,
    algorithm === "ES256"
      ? { key: publicKey, dsaEncoding: "ieee-p1363" }
      : publicKey,
    raw,
  );
  expect(isValid).toBe(true);
  return JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
    string,
    unknown
  >;
}

async function http1(
  reply: (seen: Seen) => { status: number; body: string },
): Promise<{ origin: string; seen: Array<Seen> }> {
  const seen: Array<Seen> = [];
  const server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const entry = {
        headers: request.headers,
        path: request.url ?? "",
        body: Buffer.concat(chunks),
      };
      seen.push(entry);
      const answer = reply(entry);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
  };
}

it("sends an encrypted Web Push with VAPID to an https endpoint", async () => {
  const { keys, open } = receiver();
  const vapid = generateVAPIDKeys();
  const { origin, seen } = await http1(() => ({ status: 201, body: "" }));
  const original = fetch;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) =>
    original(new URL(new URL(input).pathname, origin), init),
  );
  try {
    const result = await sendNotification(
      { endpoint: "https://push.example/send/abc", keys },
      "hello web",
      {
        vapidDetails: { subject: "mailto:ops@example.com", ...vapid },
        TTL: 60,
        urgency: "high",
        topic: "news",
      },
    );
    expect(result.statusCode).toBe(201);
  } finally {
    vi.unstubAllGlobals();
  }
  const [request] = seen;
  expect(request?.path).toBe("/send/abc");
  expect([
    request?.headers.ttl,
    request?.headers.urgency,
    request?.headers.topic,
    request?.headers["content-encoding"],
  ]).toEqual(["60", "high", "news", "aes128gcm"]);
  const [, token = "", key = ""] =
    /^vapid t=(\S+), k=(\S+)$/.exec(String(request?.headers.authorization)) ??
    [];
  expect(key).toBe(vapid.publicKey);
  expect(claims(token, Buffer.from(key, "base64url"), "ES256")).toMatchObject({
    aud: "https://push.example",
    sub: "mailto:ops@example.com",
  });
  expect(open(request?.body ?? Buffer.alloc(0))).toBe("hello web");
});

it("sends to an apns: endpoint over HTTP/2 with a provider token", async () => {
  const { keys, open } = receiver();
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const seen: Array<Seen> = [];
  const server = createHttp2Server();
  server.on("request", (request: Http2ServerRequest, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      seen.push({
        headers: request.headers,
        path: request.url,
        body: Buffer.concat(chunks),
      });
      const isGone = request.url.endsWith("/gone");
      response.writeHead(isGone ? 410 : 200, { "apns-id": "one" });
      response.end(isGone ? JSON.stringify({ reason: "Unregistered" }) : "");
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const apns = {
    keyId: "KEY1234567",
    teamId: "TEAM123456",
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
  const result = await sendNotification(
    {
      endpoint:
        "apns:a1b2c3?topic=com.example.app&environment=development&subscription=sub-1",
      keys,
    },
    "hello apns",
    { apns, TTL: 0, urgency: "low", topic: "chat" },
  );
  expect(result).toMatchObject({
    statusCode: 200,
    headers: { "apns-id": "one" },
  });
  const [request] = seen;
  expect(request?.path).toBe("/3/device/a1b2c3");
  expect([
    request?.headers["apns-topic"],
    request?.headers["apns-push-type"],
    request?.headers["apns-priority"],
    request?.headers["apns-expiration"],
    request?.headers["apns-collapse-id"],
  ]).toEqual(["com.example.app", "alert", "5", "0", "chat"]);
  const token = String(request?.headers.authorization).replace("bearer ", "");
  expect(
    JSON.parse(
      Buffer.from(token.split(".", 1)[0] ?? "", "base64url").toString(),
    ),
  ).toEqual({ alg: "ES256", kid: "KEY1234567" });
  expect(
    claims(token, publicKey.export({ format: "pem", type: "spki" }), "ES256"),
  ).toMatchObject({ iss: "TEAM123456" });
  const body = JSON.parse(request?.body.toString() ?? "{}") as {
    aps: Record<string, unknown>;
    nativium: { subscription: string; payload: string };
  };
  expect(body.aps).toEqual({
    alert: { body: "This site has been updated in the background." },
    "mutable-content": 1,
  });
  expect(body.nativium.subscription).toBe("sub-1");
  expect(open(Buffer.from(body.nativium.payload, "base64"))).toBe("hello apns");
  await expect(
    sendNotification(
      { endpoint: "apns:gone?topic=com.example.app&subscription=sub-1", keys },
      "late",
      { apns },
    ),
  ).rejects.toThrow(WebPushError);
  await expect(
    sendNotification(
      { endpoint: "apns:gone?topic=com.example.app&subscription=sub-1", keys },
      "late",
      { apns },
    ),
  ).rejects.toMatchObject({
    statusCode: 410,
    body: JSON.stringify({ reason: "Unregistered" }),
  });
});

it("sends to an fcm: endpoint through HTTP v1 with a service account token", async () => {
  const { keys, open } = receiver();
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const { origin, seen } = await http1((entry) => ({
    status: 200,
    body: JSON.stringify(
      entry.path === "/token"
        ? { access_token: "granted", expires_in: 3600 }
        : { name: "projects/demo/messages/1" },
    ),
  }));
  const fcm = {
    clientEmail: "push@demo.iam.gserviceaccount.com",
    privateKey: privateKey.export({ format: "pem", type: "pkcs8" }),
    tokenURL: `${origin}/token`,
    origin,
  };
  const subscription = {
    endpoint: "fcm:fid-123?project=demo&subscription=sub-2",
    keys,
  };
  await sendNotification(subscription, "hello fcm", {
    fcm,
    TTL: 120,
    urgency: "high",
    topic: "chat",
  });
  await sendNotification(subscription, null, { fcm });
  const [grant, first, second] = seen;
  expect(seen.length).toBe(3);
  const form = new URLSearchParams(grant?.body.toString());
  expect(form.get("grant_type")).toBe(
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  expect(
    claims(
      form.get("assertion") ?? "",
      publicKey.export({ format: "pem", type: "spki" }),
      "RS256",
    ),
  ).toMatchObject({
    iss: "push@demo.iam.gserviceaccount.com",
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: `${origin}/token`,
  });
  expect(first?.path).toBe("/v1/projects/demo/messages:send");
  expect(first?.headers.authorization).toBe("Bearer granted");
  const { message } = JSON.parse(first?.body.toString() ?? "{}") as {
    message: {
      fid: string;
      data: { subscription: string; payload: string };
      android: Record<string, string>;
    };
  };
  expect([message.fid, message.data.subscription, message.android]).toEqual([
    "fid-123",
    "sub-2",
    { priority: "high", ttl: "120s", collapse_key: "chat" },
  ]);
  expect(open(Buffer.from(message.data.payload, "base64"))).toBe("hello fcm");
  const empty = JSON.parse(second?.body.toString() ?? "{}") as {
    message: { data: { payload: string }; android: Record<string, string> };
  };
  expect([empty.message.data.payload, empty.message.android]).toEqual([
    "",
    { priority: "normal", ttl: "2419200s" },
  ]);
});

it("rejects bad options and endpoints", async () => {
  const { keys } = receiver();
  const subscription = { endpoint: "fcm:x?project=p", keys };
  const fcm = { clientEmail: "a", privateKey: "b" };
  await expect(
    sendNotification(subscription, "x", { fcm, TTL: -1 }),
  ).rejects.toThrow("TTL must be a whole number of seconds, at least 0");
  await expect(
    sendNotification({ endpoint: "apns:x", keys }, "x"),
  ).rejects.toThrow("sending to an apns: endpoint needs apns credentials");
  await expect(
    sendNotification({ endpoint: "http://x", keys }, "x"),
  ).rejects.toThrow("the subscription endpoint must be https:, apns:, or fcm:");
});
