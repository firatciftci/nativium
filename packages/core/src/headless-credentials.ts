import { Buffer } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";

type Stored = {
  id: Uint8Array;
  rpId: string;
  userId: string;
  key: webcrypto.CryptoKeyPair;
  counter: number;
  isResident: boolean;
};

type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

type Descriptor = { id: string };

type Request = {
  origin: string;
  publicKey: {
    rp?: { id: string };
    rpId?: string;
    user?: { id: string };
    challenge: string;
    pubKeyCredParams?: Array<{ alg: number }>;
    excludeCredentials?: Array<Descriptor>;
    allowCredentials?: Array<Descriptor>;
    authenticatorSelection?: { residentKey: string };
    extensions: { credProps?: boolean };
  };
};

const AAGUID = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 6, 7, 8);
const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

function concat(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.concat(parts));
}

function head(major: number, value: number): Uint8Array {
  if (value < 24) return Uint8Array.of((major << 5) | value);
  if (value < 0x1_00) return Uint8Array.of((major << 5) | 24, value);
  return Uint8Array.of((major << 5) | 25, value >> 8, value & 0xff);
}

function cbor(value: Cbor): Uint8Array {
  if (typeof value === "number")
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") {
    const bytes = new TextEncoder().encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value);
  const parts: Array<Uint8Array> = [head(5, value.size)];
  for (const [key, item] of value) parts.push(cbor(key), cbor(item));
  return concat(...parts);
}

function sha256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(data).digest());
}

function counter(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function der(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array): Uint8Array => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const trimmed = bytes.subarray(start);
    const body =
      ((trimmed[0] ?? 0) & 0x80) === 0
        ? trimmed
        : concat(Uint8Array.of(0), trimmed);
    return concat(Uint8Array.of(0x02, body.length), body);
  };
  const body = concat(integer(raw.subarray(0, 32)), integer(raw.subarray(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

function text(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function clientData(type: string, request: Request): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      type,
      challenge: request.publicKey.challenge,
      origin: request.origin,
      crossOrigin: false,
    }),
  );
}

function failure(name: string): DOMException {
  return new DOMException(name, name);
}

export class HeadlessCredentials {
  private readonly stored: Array<Stored> = [];
  private waiting:
    | ((receipt: { status: string; message: string }) => void)
    | null = null;

  isAvailable = true;

  hasSmsBackend = true;

  google: (request: {
    clientId: string;
    nonce: string;
    isAutoSelect: boolean;
    isAuthorizedOnly: boolean;
  }) => Promise<string> = async () => {
    throw new DOMException("No Google account is signed in.", "NetworkError");
  };

  private async create(request: Request): Promise<string> {
    const { publicKey } = request;
    const rpId = publicKey.rp?.id ?? "";
    const excluded = new Set(
      (publicKey.excludeCredentials ?? []).map((item) => item.id),
    );
    if (
      this.stored.some(
        (entry) => entry.rpId === rpId && excluded.has(text(entry.id)),
      )
    )
      throw failure("InvalidStateError");
    if ((publicKey.pubKeyCredParams ?? []).every((item) => item.alg !== -7))
      throw failure("NotAllowedError");
    const key = await webcrypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const id = webcrypto.getRandomValues(new Uint8Array(32));
    const jwk = await webcrypto.subtle.exportKey("jwk", key.publicKey);
    const cose = cbor(
      new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(String(jwk.x), "base64url"))],
        [-3, new Uint8Array(Buffer.from(String(jwk.y), "base64url"))],
      ]),
    );
    const isResident =
      publicKey.authenticatorSelection?.residentKey !== "discouraged";
    const entry: Stored = {
      id,
      rpId,
      userId: publicKey.user?.id ?? "",
      key,
      counter: 1,
      isResident,
    };
    this.stored.push(entry);
    const authenticatorData = concat(
      sha256(new TextEncoder().encode(rpId)),
      Uint8Array.of(UP | UV | AT),
      counter(entry.counter),
      AAGUID,
      Uint8Array.of(0, id.length),
      id,
      cose,
    );
    return JSON.stringify({
      id: text(id),
      authenticatorAttachment: "platform",
      clientExtensionResults:
        publicKey.extensions.credProps === true
          ? { credProps: { rk: isResident } }
          : {},
      response: {
        clientDataJSON: text(clientData("webauthn.create", request)),
        attestationObject: text(
          cbor(
            new Map<Cbor, Cbor>([
              ["fmt", "none"],
              ["attStmt", new Map()],
              ["authData", authenticatorData],
            ]),
          ),
        ),
        transports: ["internal"],
      },
    });
  }

  private async get(request: Request): Promise<string> {
    const { publicKey } = request;
    const rpId = publicKey.rpId ?? "";
    const allowed = new Set(
      (publicKey.allowCredentials ?? []).map((item) => item.id),
    );
    const found = this.stored.find(
      (entry) =>
        entry.rpId === rpId &&
        (allowed.size === 0 ? entry.isResident : allowed.has(text(entry.id))),
    );
    if (found == null) throw failure("NotAllowedError");
    found.counter += 1;
    const data = clientData("webauthn.get", request);
    const authenticatorData = concat(
      sha256(new TextEncoder().encode(rpId)),
      Uint8Array.of(UP | UV),
      counter(found.counter),
    );
    const raw = new Uint8Array(
      await webcrypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        found.key.privateKey,
        concat(authenticatorData, sha256(data)),
      ),
    );
    return JSON.stringify({
      id: text(found.id),
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: text(data),
        authenticatorData: text(authenticatorData),
        signature: text(der(raw)),
        userHandle: found.isResident ? found.userId : null,
      },
    });
  }

  private answer(status: string, message: string): void {
    const { waiting } = this;
    this.waiting = null;
    waiting?.({ status, message });
  }

  get isWaitingForSms(): boolean {
    return this.waiting != null;
  }

  sms(message: string): void {
    this.answer("received", message);
  }

  declineSms(): void {
    this.answer("declined", "");
  }

  get passkeys(): Array<{
    id: string;
    rpId: string;
    userId: string;
    isDiscoverable: boolean;
  }> {
    return this.stored.map((entry) => ({
      id: text(entry.id),
      rpId: entry.rpId,
      userId: entry.userId,
      isDiscoverable: entry.isResident,
    }));
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      isAvailable: async () => this.isAvailable,
      create: async (request: string) =>
        this.create(JSON.parse(request) as Request),
      get: async (request: string) => this.get(JSON.parse(request) as Request),
      cancel: () => {},
      googleIdToken: async (
        clientId: string,
        nonce: string,
        isAutoSelect: boolean,
        isAuthorizedOnly: boolean,
      ) => this.google({ clientId, nonce, isAutoSelect, isAuthorizedOnly }),
      receiveOtp: async () => {
        if (!this.hasSmsBackend) return { status: "unavailable", message: "" };
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
      stopOtp: () => {
        this.waiting = null;
      },
    };
  }
}
