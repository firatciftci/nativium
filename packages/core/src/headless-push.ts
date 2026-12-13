import { Buffer } from "node:buffer";
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

type Emit = (event: string, detail: unknown) => void;

export function encryptPush(
  p256dh: Buffer,
  auth: Buffer,
  plaintext: Buffer,
): Buffer {
  const ecdh = createECDH("prime256v1");
  const senderKey = ecdh.generateKeys();
  const secret = ecdh.computeSecret(p256dh);
  const ikm = Buffer.from(
    hkdfSync(
      "sha256",
      secret,
      auth,
      Buffer.concat([Buffer.from("WebPush: info\0"), p256dh, senderKey]),
      32,
    ),
  );
  const salt = randomBytes(16);
  const cek = hkdfSync(
    "sha256",
    ikm,
    salt,
    "Content-Encoding: aes128gcm\0",
    16,
  );
  const nonce = hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12);
  const cipher = createCipheriv(
    "aes-128-gcm",
    Buffer.from(cek),
    Buffer.from(nonce),
  );
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(4096, 16);
  header[20] = senderKey.length;
  return Buffer.concat([header, senderKey, sealed]);
}

export class HeadlessPush {
  private readonly emit: Emit;
  private readonly waiting = new Map<string, () => void>();
  private next = 0;

  isAvailable = true;
  isRegistered = false;

  constructor(emit: Emit) {
    this.emit = emit;
  }

  async send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    data?: string | Uint8Array,
  ): Promise<void> {
    const payload =
      data == null
        ? ""
        : encryptPush(
            Buffer.from(subscription.keys.p256dh, "base64url"),
            Buffer.from(subscription.keys.auth, "base64url"),
            Buffer.from(data),
          ).toString("base64");
    await this.deliver(
      new URL(subscription.endpoint).searchParams.get("subscription") ?? "",
      payload,
    );
  }

  async deliver(subscription: string, payload: string): Promise<void> {
    const id = String(++this.next);
    const done = new Promise<void>((resolve) => {
      this.waiting.set(id, resolve);
    });
    this.emit("received", { id, subscription, payload });
    await done;
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      register: async () => {
        if (!this.isAvailable) throw new Error("no push service");
        this.isRegistered = true;
        return "headless:push";
      },
      unregister: async () => {
        this.isRegistered = false;
      },
      finish: (id: string) => {
        this.waiting.get(id)?.();
        this.waiting.delete(id);
      },
    };
  }
}
