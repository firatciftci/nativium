import type {
  CipherGCMTypes,
  KeyObject,
  PublicEncryptKeyObjectInput,
} from "node:crypto";
import { Buffer } from "node:buffer";
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  pbkdf2Sync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { binding } from "#binding";
import type { KeyHandle, SubtleArgument, SubtleBackend } from "./host.ts";
import { CURVES, ecPkcs8, ecSpki, toBigInt } from "./web/parts/subtle/der.ts";

const native = binding as {
  cryptoKeyNew: (bytes: Buffer, isExtractable: boolean) => number;
  cryptoKeyRelease: (id: number) => void;
  cryptoKeyExtractable: (id: number) => boolean;
  cryptoKeyRead: (id: number) => Buffer | null;
  cryptoSeal: (id: number) => Buffer | null;
  cryptoUnseal: (sealed: Buffer) => number;
  ed25519Public: (id: number) => Buffer | null;
  ed25519Sign: (id: number, message: Buffer) => Buffer | null;
  ed25519Verify: (key: Buffer, message: Buffer, signature: Buffer) => boolean;
  x25519Public: (id: number) => Buffer | null;
  x25519Derive: (id: number, peer: Buffer) => Buffer | null;
  mlKemPublic: (level: number, id: number) => Buffer | null;
  mlKemEncapsulate: (level: number, key: Buffer) => Array<Buffer> | null;
  mlKemDecapsulate: (
    level: number,
    id: number,
    ciphertext: Buffer,
  ) => Buffer | null;
  mlDsaPublic: (level: number, id: number) => Buffer | null;
  mlDsaSign: (
    level: number,
    id: number,
    message: Buffer,
    context: Buffer,
  ) => Buffer | null;
  mlDsaVerify: (
    level: number,
    key: Buffer,
    message: Buffer,
    context: Buffer,
    signature: Buffer,
  ) => boolean;
  chacha20Poly1305: (
    key: Buffer,
    iv: Buffer,
    aad: Buffer,
    data: Buffer,
    isEncrypt: boolean,
  ) => Buffer | null;
};

const ids = new WeakMap<object, number>();
const registry = new FinalizationRegistry<number>((id) => {
  native.cryptoKeyRelease(id);
});

function wrap(id: number): KeyHandle {
  const handle: KeyHandle = Object.freeze({});
  ids.set(handle, id);
  registry.register(handle, id);
  return handle;
}

function fail(name: string, message = ""): never {
  throw new Error(`SubtleError:${name}${message === "" ? "" : `:${message}`}`);
}

function idOf(value: SubtleArgument | undefined): number {
  const id = typeof value === "object" ? ids.get(value) : undefined;
  return id ?? fail("OperationError");
}

function bytes(value: SubtleArgument | undefined): Buffer {
  if (typeof value !== "object") return fail("OperationError");
  const id = ids.get(value);
  if (id == null) return Buffer.from(new Uint8Array(value as ArrayBuffer));
  return native.cryptoKeyRead(id) ?? fail("OperationError");
}

function text(value: SubtleArgument | undefined): string {
  return typeof value === "string" ? value : fail("OperationError");
}

function number(value: SubtleArgument | undefined): number {
  return typeof value === "number" ? value : fail("OperationError");
}

function hashName(value: SubtleArgument | undefined): string {
  return text(value).replace("-", "").toLowerCase();
}

function aes(key: Buffer, mode: string): string {
  return `aes-${key.length * 8}-${mode}`;
}

function gcm(key: Buffer): CipherGCMTypes {
  return `aes-${key.length * 8}-gcm` as CipherGCMTypes;
}

function attempt<T>(run: () => T): T {
  try {
    return run();
  } catch {
    return fail("OperationError");
  }
}

function flag(isSet: boolean): Array<Uint8Array> {
  return [Uint8Array.of(isSet ? 1 : 0)];
}

function privateKey(value: SubtleArgument | undefined): KeyObject {
  return createPrivateKey({ key: bytes(value), format: "der", type: "pkcs8" });
}

function publicKey(value: SubtleArgument | undefined): KeyObject {
  return createPublicKey({ key: bytes(value), format: "der", type: "spki" });
}

function cipher(
  name: string,
  key: Buffer,
  iv: Buffer,
  data: Buffer,
  isDecrypt = false,
): Buffer {
  const instance = isDecrypt
    ? createDecipheriv(name, key, iv)
    : createCipheriv(name, key, iv);
  return Buffer.concat([instance.update(data), instance.final()]);
}

function hkdf(
  hash: string,
  key: Buffer,
  salt: Buffer,
  info: Buffer,
  length: number,
): Buffer {
  const prk = createHmac(hash, salt).update(key).digest();
  const blocks: Array<Buffer> = [];
  let previous = Buffer.alloc(0);
  for (let index = 1; blocks.length * prk.length < length; index++) {
    previous = createHmac(hash, prk)
      .update(previous)
      .update(info)
      .update(Uint8Array.of(index))
      .digest();
    blocks.push(previous);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

const NODE_CURVES: Record<string, string> = {
  "P-256": "prime256v1",
  "P-384": "secp384r1",
  "P-521": "secp521r1",
};

function jwkNumber(value: unknown): bigint {
  return toBigInt(Buffer.from(String(value), "base64url"));
}

const KW_IV = Buffer.from("A6A6A6A6A6A6A6A6", "hex");

const OPS: Record<string, (args: Array<SubtleArgument>) => Array<Uint8Array>> =
  {
    import: ([data]) => [bytes(data)],
    export: ([key]) => {
      if (!native.cryptoKeyExtractable(idOf(key)))
        fail("InvalidAccessError", "key is not extractable");
      return [bytes(key)];
    },
    random: ([length]) => [randomBytes(number(length))],
    slice: ([source, bits]) => {
      const size = number(bits);
      const out = Uint8Array.from(
        bytes(source).subarray(0, Math.ceil(size / 8)),
      );
      const rest = size % 8;
      const last = out.length - 1;
      if (rest !== 0)
        out[last] = (out[last] ?? 0) & ((0xff << (8 - rest)) & 0xff);
      return [out];
    },
    seal: ([key]) => [native.cryptoSeal(idOf(key)) ?? fail("DataCloneError")],
    digest: ([hash, data]) => [
      createHash(hashName(hash)).update(bytes(data)).digest(),
    ],
    hmac: ([hash, key, data]) => [
      createHmac(hashName(hash), bytes(key)).update(bytes(data)).digest(),
    ],
    pbkdf2: ([hash, password, salt, iterations, length]) => [
      pbkdf2Sync(
        bytes(password),
        bytes(salt),
        number(iterations),
        number(length),
        hashName(hash),
      ),
    ],
    hkdf: ([hash, key, salt, info, length]) => [
      hkdf(
        hashName(hash),
        bytes(key),
        bytes(salt),
        bytes(info),
        number(length),
      ),
    ],
    "aes-cbc-encrypt": ([key, iv, data]) => {
      const secret = bytes(key);
      return [cipher(aes(secret, "cbc"), secret, bytes(iv), bytes(data))];
    },
    "aes-cbc-decrypt": ([key, iv, data]) => {
      const secret = bytes(key);
      const name = aes(secret, "cbc");
      return [
        attempt(() => cipher(name, secret, bytes(iv), bytes(data), true)),
      ];
    },
    "aes-ctr": ([key, counter, data]) => {
      const secret = bytes(key);
      return [cipher(aes(secret, "ctr"), secret, bytes(counter), bytes(data))];
    },
    "aes-gcm-encrypt": ([key, iv, ad, data]) => {
      const secret = bytes(key);
      const instance = createCipheriv(gcm(secret), secret, bytes(iv), {
        authTagLength: 16,
      });
      instance.setAAD(bytes(ad));
      const body = Buffer.concat([
        instance.update(bytes(data)),
        instance.final(),
      ]);
      return [Buffer.concat([body, instance.getAuthTag()])];
    },
    "aes-gcm-decrypt": ([key, iv, ad, data]) => {
      const secret = bytes(key);
      const input = bytes(data);
      return [
        attempt(() => {
          const instance = createDecipheriv(gcm(secret), secret, bytes(iv), {
            authTagLength: 16,
          });
          instance.setAAD(bytes(ad));
          instance.setAuthTag(input.subarray(-16));
          const body = input.subarray(0, -16);
          return Buffer.concat([instance.update(body), instance.final()]);
        }),
      ];
    },
    "aes-kw-wrap": ([key, data]) => {
      const secret = bytes(key);
      const name = `id-aes${secret.length * 8}-wrap`;
      return [attempt(() => cipher(name, secret, KW_IV, bytes(data)))];
    },
    "aes-kw-unwrap": ([key, data]) => {
      const secret = bytes(key);
      const name = `id-aes${secret.length * 8}-wrap`;
      return [attempt(() => cipher(name, secret, KW_IV, bytes(data), true))];
    },
    "ec-generate": ([name]) => {
      const curve = CURVES.find((each) => each.name === text(name));
      const nodeCurve = NODE_CURVES[text(name)];
      if (curve == null || nodeCurve == null) return fail("NotSupportedError");
      const pair = generateKeyPairSync("ec", { namedCurve: nodeCurve });
      const jwk = pair.privateKey.export({ format: "jwk" });
      const point = { x: jwkNumber(jwk.x), y: jwkNumber(jwk.y) };
      const d = jwkNumber(jwk.d);
      return [ecPkcs8({ curve, d, point }), ecSpki({ curve, point })];
    },
    "ecdsa-sign": ([hash, key, data]) => [
      attempt(() =>
        sign(hashName(hash), bytes(data), {
          key: privateKey(key),
          dsaEncoding: "ieee-p1363",
        }),
      ),
    ],
    "ecdsa-verify": ([hash, key, data, signature]) =>
      flag(
        isVerified(() =>
          verify(
            hashName(hash),
            bytes(data),
            { key: publicKey(key), dsaEncoding: "ieee-p1363" },
            bytes(signature),
          ),
        ),
      ),
    ecdh: ([key, peer]) => [
      attempt(() =>
        diffieHellman({
          privateKey: privateKey(key),
          publicKey: publicKey(peer),
        }),
      ),
    ],
    "rsa-generate": ([bits, exponent]) => {
      const pair = generateKeyPairSync("rsa", {
        modulusLength: number(bits),
        publicExponent: Number(toBigInt(bytes(exponent))),
      });
      return [
        pair.privateKey.export({ format: "der", type: "pkcs8" }),
        pair.publicKey.export({ format: "der", type: "spki" }),
      ];
    },
    "rsassa-sign": ([hash, key, data]) => [
      attempt(() =>
        sign(hashName(hash), bytes(data), {
          key: privateKey(key),
          padding: constants.RSA_PKCS1_PADDING,
        }),
      ),
    ],
    "rsassa-verify": ([hash, key, data, signature]) =>
      flag(
        isVerified(() =>
          verify(
            hashName(hash),
            bytes(data),
            { key: publicKey(key), padding: constants.RSA_PKCS1_PADDING },
            bytes(signature),
          ),
        ),
      ),
    "rsa-pss-sign": ([hash, key, salt, data]) => [
      attempt(() =>
        sign(hashName(hash), bytes(data), {
          key: privateKey(key),
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: number(salt),
        }),
      ),
    ],
    "rsa-pss-verify": ([hash, key, salt, data, signature]) =>
      flag(
        isVerified(() =>
          verify(
            hashName(hash),
            bytes(data),
            {
              key: publicKey(key),
              padding: constants.RSA_PKCS1_PSS_PADDING,
              saltLength: number(salt),
            },
            bytes(signature),
          ),
        ),
      ),
    "rsa-oaep-encrypt": ([hash, key, label, data]) => [
      attempt(() =>
        publicEncrypt(oaep(publicKey(key), hash, label), bytes(data)),
      ),
    ],
    "rsa-oaep-decrypt": ([hash, key, label, data]) => [
      attempt(() =>
        privateDecrypt(oaep(privateKey(key), hash, label), bytes(data)),
      ),
    ],
    "ed25519-public": ([key]) => [
      native.ed25519Public(idOf(key)) ?? fail("OperationError"),
    ],
    "ed25519-sign": ([key, data]) => [
      native.ed25519Sign(idOf(key), bytes(data)) ?? fail("OperationError"),
    ],
    "ed25519-verify": ([key, data, signature]) =>
      flag(native.ed25519Verify(bytes(key), bytes(data), bytes(signature))),
    "x25519-public": ([key]) => [
      native.x25519Public(idOf(key)) ?? fail("OperationError"),
    ],
    "x25519-derive": ([key, peer]) => [
      native.x25519Derive(idOf(key), bytes(peer)) ?? fail("OperationError"),
    ],
    "ml-kem-public": ([level, key]) => [
      native.mlKemPublic(number(level), idOf(key)) ?? fail("OperationError"),
    ],
    "ml-kem-encapsulate": ([level, key]) =>
      native.mlKemEncapsulate(number(level), bytes(key)) ??
      fail("OperationError"),
    "ml-kem-decapsulate": ([level, key, ciphertext]) => [
      native.mlKemDecapsulate(number(level), idOf(key), bytes(ciphertext)) ??
        fail("OperationError"),
    ],
    "ml-dsa-public": ([level, key]) => [
      native.mlDsaPublic(number(level), idOf(key)) ?? fail("OperationError"),
    ],
    "ml-dsa-sign": ([level, key, data, context]) => [
      native.mlDsaSign(number(level), idOf(key), bytes(data), bytes(context)) ??
        fail("OperationError"),
    ],
    "ml-dsa-verify": ([level, key, data, context, signature]) =>
      flag(
        native.mlDsaVerify(
          number(level),
          bytes(key),
          bytes(data),
          bytes(context),
          bytes(signature),
        ),
      ),
    "chacha20-poly1305-encrypt": ([key, iv, ad, data]) => [
      native.chacha20Poly1305(
        bytes(key),
        bytes(iv),
        bytes(ad),
        bytes(data),
        true,
      ) ?? fail("OperationError"),
    ],
    "chacha20-poly1305-decrypt": ([key, iv, ad, data]) => [
      native.chacha20Poly1305(
        bytes(key),
        bytes(iv),
        bytes(ad),
        bytes(data),
        false,
      ) ?? fail("OperationError"),
    ],
  };

function oaep(
  key: KeyObject,
  hash: SubtleArgument | undefined,
  label: SubtleArgument | undefined,
): PublicEncryptKeyObjectInput {
  const oaepLabel = bytes(label);
  return {
    key,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: hashName(hash),
    ...(oaepLabel.length > 0 && { oaepLabel }),
  };
}

function isVerified(isValid: () => boolean): boolean {
  try {
    return isValid();
  } catch {
    return false;
  }
}

function bufferOf(value: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(value.length);
  new Uint8Array(out).set(value);
  return out;
}

export const subtle: SubtleBackend = (op, args, outputs = []) => {
  if (op === "unseal") {
    const id = native.cryptoUnseal(bytes(args[0]));
    return id === 0 ? fail("DataError") : [wrap(id)];
  }
  const run = OPS[op] ?? fail("NotSupportedError", op);
  return run(args).map((value, index) => {
    const mode = outputs[index] ?? 0;
    if (mode === 0) return bufferOf(value);
    return wrap(native.cryptoKeyNew(Buffer.from(value), mode === 2));
  });
};

export function randomBuffer(length: number): ArrayBuffer {
  return bufferOf(randomBytes(length));
}
