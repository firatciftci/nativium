import type { KeyHandle } from "#host";
import { DOMException } from "#web/events";
import { registerHostType } from "#web/host-types";
import { idl, slotted } from "#web/idl";
import { isArrayBuffer } from "#web/subtle-backend";
import type { Family, Format, KeyData, Pair, Params } from "./algorithms.ts";
import type { Jwk } from "./jwk.ts";
import {
  call,
  copy,
  DECAPSULATE_BITS,
  DECAPSULATE_KEY,
  DECRYPT,
  DERIVE_BITS,
  DERIVE_KEY,
  digest,
  ENCAPSULATE_BITS,
  ENCAPSULATE_KEY,
  ENCRYPT,
  FAMILIES,
  modeOf,
  SIGN,
  TAG_LENGTHS,
  UNWRAP_KEY,
  VERIFY,
  WRAP_KEY,
} from "./algorithms.ts";
import { dataError, usageNames, USAGES } from "./jwk.ts";

const parseJson = JSON.parse;
const stringify = JSON.stringify;
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

class Rejection {
  readonly name: string;
  readonly message: string;

  constructor(name: string, message: string) {
    this.name = name;
    this.message = message;
  }
}

function typeError(message: string): Rejection {
  return new Rejection("TypeError", message);
}

function join(...parts: Array<string>): string {
  return parts.join(": ");
}

function invalidAccess(message: string): never {
  throw new DOMException(message, "InvalidAccessError");
}

function idlString(value: unknown): string {
  if (typeof value === "symbol")
    throw typeError("Cannot convert a Symbol value to a string");
  return String(value);
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function viewBytes(view: ArrayBufferView): Uint8Array {
  if (!isArrayBuffer(view.buffer))
    throw typeError("The provided ArrayBufferView value must not be shared.");
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

function snapshot(bytes: Uint8Array): Uint8Array {
  const result = new Uint8Array(bytes.length);
  if (bytes.length > 0) result.set(bytes);
  return result;
}

function bufferSource(value: unknown): Uint8Array {
  if (ArrayBuffer.isView(value)) return viewBytes(value);
  if (isArrayBuffer(value)) return new Uint8Array(value);
  if (
    isObject(value) &&
    Object.prototype.toString.call(value) === "[object SharedArrayBuffer]"
  )
    throw typeError("Failed to convert value to 'ArrayBuffer'.");
  throw typeError(
    "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
  );
}

function sequence(value: unknown): Array<string> {
  if (!isObject(value))
    throw typeError("The provided value cannot be converted to a sequence.");
  const method: unknown = Reflect.get(value, Symbol.iterator);
  if (typeof method !== "function")
    throw typeError("The object must have a callable @@iterator property.");
  const items: Array<string> = [];
  const iterable = {
    [Symbol.iterator]: (): Iterator<unknown> =>
      Reflect.apply(method, value, []) as Iterator<unknown>,
  };
  for (const item of iterable) items.push(idlString(item));
  return items;
}

function identifier(value: unknown): object | string {
  return isObject(value) ? value : idlString(value);
}

const JWK_STRINGS = [
  "alg",
  "crv",
  "d",
  "dp",
  "dq",
  "e",
  "ext",
  "k",
  "key_ops",
  "kty",
  "n",
  "oth",
  "p",
  "priv",
  "pub",
  "q",
  "qi",
  "use",
  "x",
  "y",
];

function jsonWebKey(value: object | null | undefined): Jwk {
  const jwk: Jwk = {};
  for (const name of JWK_STRINGS) {
    const member: unknown =
      value == null ? undefined : Reflect.get(value, name);
    if (member === undefined) continue;
    try {
      switch (name) {
        case "ext": {
          jwk.ext = Boolean(member);
          break;
        }
        case "key_ops": {
          jwk.key_ops = sequence(member);
          break;
        }
        case "oth": {
          otherPrimes(member);
          break;
        }
        default: {
          jwk[name] = idlString(member);
        }
      }
    } catch (error) {
      if (!(error instanceof Rejection)) throw error;
      throw new Rejection(
        error.name,
        `Failed to read the '${name}' property from 'JsonWebKey': ${error.message}`,
      );
    }
  }
  return jwk;
}

function otherPrimes(value: unknown): void {
  if (!isObject(value))
    throw typeError("The provided value cannot be converted to a sequence.");
  const method: unknown = Reflect.get(value, Symbol.iterator);
  if (typeof method !== "function")
    throw typeError("The object must have a callable @@iterator property.");
  const iterable = {
    [Symbol.iterator]: (): Iterator<unknown> =>
      Reflect.apply(method, value, []) as Iterator<unknown>,
  };
  for (const item of iterable) {
    if (item == null) continue;
    if (!isObject(item))
      throw typeError(
        "The provided value is not of type 'RsaOtherPrimesInfo'.",
      );
    for (const name of ["d", "r", "t"]) {
      const member: unknown = Reflect.get(item, name);
      if (member !== undefined) idlString(member);
    }
  }
}

type KeyDataArgument = Uint8Array | Jwk;

function keyDataArgument(value: unknown): KeyDataArgument {
  if (ArrayBuffer.isView(value)) return viewBytes(value);
  if (isArrayBuffer(value)) return new Uint8Array(value);
  if (value == null || isObject(value)) return jsonWebKey(value);
  throw typeError(
    "The provided value is not of type '(ArrayBuffer or ArrayBufferView or JsonWebKey)'.",
  );
}

type Op =
  | "encrypt"
  | "decrypt"
  | "sign"
  | "verify"
  | "digest"
  | "generateKey"
  | "importKey"
  | "get key length"
  | "deriveBits"
  | "wrapKey"
  | "unwrapKey"
  | "exportKey"
  | "encapsulate"
  | "decapsulate";

type Table = Partial<Record<Op, string>>;

function cipher(params: string): Table {
  return {
    encrypt: params,
    decrypt: params,
    generateKey: "AesKeyGenParams",
    importKey: "None",
    "get key length": "AesDerivedKeyParams",
    wrapKey: params,
    unwrapKey: params,
    exportKey: "None",
  };
}

function rsaTable(operations: Table): Table {
  return {
    ...operations,
    generateKey: "RsaHashedKeyGenParams",
    importKey: "RsaHashedImportParams",
    exportKey: "None",
  };
}

const RSA_OAEP = "RsaOaepParams";

const KEM: Table = {
  generateKey: "None",
  importKey: "None",
  exportKey: "None",
  encapsulate: "None",
  decapsulate: "None",
};

const DSA: Table = {
  sign: "ContextParams",
  verify: "ContextParams",
  generateKey: "None",
  importKey: "None",
  exportKey: "None",
};

const ALGORITHMS: Record<string, Table> = {
  "AES-CBC": cipher("AesCbcParams"),
  HMAC: {
    sign: "None",
    verify: "None",
    generateKey: "HmacKeyGenParams",
    importKey: "HmacImportParams",
    "get key length": "HmacImportParams",
    exportKey: "None",
  },
  "RSASSA-PKCS1-v1_5": rsaTable({ sign: "None", verify: "None" }),
  "SHA-1": { digest: "None" },
  "SHA-256": { digest: "None" },
  "SHA-384": { digest: "None" },
  "SHA-512": { digest: "None" },
  "AES-GCM": cipher("AeadParams"),
  "RSA-OAEP": rsaTable({
    encrypt: RSA_OAEP,
    decrypt: RSA_OAEP,
    wrapKey: RSA_OAEP,
    unwrapKey: RSA_OAEP,
  }),
  "AES-CTR": cipher("AesCtrParams"),
  "AES-KW": {
    generateKey: "AesKeyGenParams",
    importKey: "None",
    "get key length": "AesDerivedKeyParams",
    wrapKey: "None",
    unwrapKey: "None",
    exportKey: "None",
  },
  "RSA-PSS": rsaTable({ sign: "RsaPssParams", verify: "RsaPssParams" }),
  ECDSA: {
    sign: "EcdsaParams",
    verify: "EcdsaParams",
    generateKey: "EcKeyGenParams",
    importKey: "EcKeyImportParams",
    exportKey: "None",
  },
  ECDH: {
    generateKey: "EcKeyGenParams",
    importKey: "EcKeyImportParams",
    deriveBits: "EcdhKeyDeriveParams",
    exportKey: "None",
  },
  HKDF: {
    importKey: "None",
    "get key length": "None",
    deriveBits: "HkdfParams",
  },
  PBKDF2: {
    importKey: "None",
    "get key length": "None",
    deriveBits: "Pbkdf2Params",
  },
  Ed25519: {
    sign: "None",
    verify: "None",
    generateKey: "None",
    importKey: "None",
    exportKey: "None",
  },
  X25519: {
    generateKey: "None",
    importKey: "None",
    deriveBits: "EcdhKeyDeriveParams",
    exportKey: "None",
  },
  "ML-KEM-768": KEM,
  "ML-KEM-1024": KEM,
  "ML-DSA-44": DSA,
  "ML-DSA-65": DSA,
  "ML-DSA-87": DSA,
  "ChaCha20-Poly1305": {
    ...cipher("AeadParams"),
    generateKey: "None",
    "get key length": "None",
  },
};

const NAMES = new Map(
  Object.keys(ALGORITHMS).map((name) => [name.toUpperCase(), name]),
);

function get(dict: object | undefined, name: string): unknown {
  return dict == null ? undefined : Reflect.get(dict, name);
}

function buffer(
  dict: object | undefined,
  name: string,
  context: Array<string>,
  isRequired: boolean,
): Uint8Array | undefined {
  const value = get(dict, name);
  if (value === undefined) {
    if (isRequired)
      throw typeError(join(...context, name, "Missing required property"));
    return undefined;
  }
  if (ArrayBuffer.isView(value)) return snapshot(viewBytes(value));
  if (isArrayBuffer(value)) return snapshot(new Uint8Array(value));
  throw typeError(join(...context, name, "Not a BufferSource"));
}

function integer(
  dict: object | undefined,
  name: string,
  context: Array<string>,
  max: number,
  isRequired: boolean,
): number | undefined {
  const value = get(dict, name);
  if (value === undefined) {
    if (isRequired)
      throw typeError(join(...context, name, "Missing required property"));
    return undefined;
  }
  let number = NaN;
  if (typeof value !== "symbol" && typeof value !== "bigint")
    try {
      number = Number(value);
    } catch {
      number = NaN;
    }
  if (Number.isNaN(number))
    throw typeError(join(...context, name, "Is not a number"));
  number = Math.trunc(number);
  if (!Number.isFinite(number) || number < 0 || number > max)
    throw typeError(join(...context, name, "Outside of numeric range"));
  return number;
}

function hashOf(dict: object | undefined, context: Array<string>): string {
  const value = get(dict, "hash");
  if (value === undefined)
    throw typeError(
      join(...context, "hash", "Missing or not an AlgorithmIdentifier"),
    );
  return normalize(identifier(value), "digest", [...context, "hash"]).name;
}

const PARSERS: Record<
  string,
  (dict: object | undefined, context: Array<string>, params: Params) => void
> = {
  AesCbcParams: (dict, context, params) => {
    params.iv = buffer(dict, "iv", context, true);
  },
  AesKeyGenParams: (dict, context, params) => {
    params.length = integer(dict, "length", context, 0xff_ff, true);
  },
  AesDerivedKeyParams: (dict, context, params) => {
    params.length = integer(dict, "length", context, 0xff_ff, true);
  },
  HmacImportParams: (dict, context, params) => {
    params.hash = hashOf(dict, context);
    params.length = integer(dict, "length", context, 0xff_ff_ff_ff, false);
  },
  HmacKeyGenParams: (dict, context, params) => {
    params.hash = hashOf(dict, context);
    params.length = integer(dict, "length", context, 0xff_ff_ff_ff, false);
  },
  RsaHashedImportParams: (dict, context, params) => {
    params.hash = hashOf(dict, context);
  },
  RsaHashedKeyGenParams: (dict, context, params) => {
    params.modulusLength = integer(
      dict,
      "modulusLength",
      context,
      0xff_ff_ff_ff,
      true,
    );
    const exponent = get(dict, "publicExponent");
    if (
      !ArrayBuffer.isView(exponent) ||
      Object.prototype.toString.call(exponent) !== "[object Uint8Array]"
    )
      throw typeError(
        join(...context, "publicExponent", "Missing or not a Uint8Array"),
      );
    const bytes = new Uint8Array(
      exponent.buffer,
      exponent.byteOffset,
      exponent.byteLength,
    ).slice();
    params.publicExponent = bytes.length === 0 ? new Uint8Array(1) : bytes;
    params.hash = hashOf(dict, context);
  },
  AesCtrParams: (dict, context, params) => {
    params.counter = buffer(dict, "counter", context, true);
    params.length = integer(dict, "length", context, 0xff, true);
  },
  AeadParams: (dict, context, params) => {
    params.iv = buffer(dict, "iv", context, true);
    params.additionalData = buffer(dict, "additionalData", context, false);
    params.tagLength = integer(dict, "tagLength", context, 0xff, false);
  },
  ContextParams: (dict, context, params) => {
    params.context = buffer(dict, "context", context, false);
  },
  RsaOaepParams: (dict, context, params) => {
    params.label = buffer(dict, "label", context, false);
  },
  RsaPssParams: (dict, context, params) => {
    params.saltLength = integer(
      dict,
      "saltLength",
      context,
      0xff_ff_ff_ff,
      true,
    );
  },
  EcdsaParams: (dict, context, params) => {
    params.hash = hashOf(dict, context);
  },
  EcKeyGenParams: namedCurve,
  EcKeyImportParams: namedCurve,
  EcdhKeyDeriveParams: (dict, context, params) => {
    const value = get(dict, "public");
    if (value === undefined)
      throw typeError(join(...context, "public", "Missing required property"));
    params.public = keyOf(value);
    if (params.public == null)
      throw typeError(join(...context, "public", "Must be a CryptoKey"));
  },
  HkdfParams: (dict, context, params) => {
    params.hash = hashOf(dict, context);
    params.salt = buffer(dict, "salt", context, true);
    params.info = buffer(dict, "info", context, true);
  },
  Pbkdf2Params: (dict, context, params) => {
    params.salt = buffer(dict, "salt", context, true);
    params.iterations = integer(
      dict,
      "iterations",
      context,
      0xff_ff_ff_ff,
      true,
    );
    params.hash = hashOf(dict, context);
  },
};

function namedCurve(
  dict: object | undefined,
  context: Array<string>,
  params: Params,
): void {
  const value = get(dict, "namedCurve");
  if (value === undefined)
    throw typeError(join(...context, "namedCurve", "Missing or not a string"));
  const curve = idlString(value);
  if (curve !== "P-256" && curve !== "P-384" && curve !== "P-521")
    throw new Rejection(
      "NotSupportedError",
      join(...context, "Unrecognized namedCurve"),
    );
  params.namedCurve = curve;
}

export function normalizeKeyGen(value: unknown, prefix: string): Params {
  try {
    return normalize(identifier(value), "generateKey");
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    const message = `${prefix}${error.message}`;
    throw error.name === "TypeError"
      ? new TypeError(message)
      : new DOMException(message, error.name);
  }
}

function normalize(
  algorithm: object | string,
  op: Op,
  context: Array<string> = [],
): Params {
  let dict: object | undefined;
  let name: string;
  if (typeof algorithm === "string") name = algorithm;
  else {
    dict = algorithm;
    const value: unknown = Reflect.get(algorithm, "name");
    if (value === undefined)
      throw typeError(
        join(...context, "Algorithm", "name", "Missing or not a string"),
      );
    name = idlString(value);
  }
  const canonical = [...name].every((character) => character <= "\u{7F}")
    ? NAMES.get(name.toUpperCase())
    : undefined;
  if (canonical == null)
    throw new Rejection(
      "NotSupportedError",
      join(...context, "Algorithm", "Unrecognized name"),
    );
  const type = ALGORITHMS[canonical]?.[op];
  if (type == null)
    throw new Rejection(
      "NotSupportedError",
      join(...context, canonical, "Unsupported operation", op),
    );
  const params: Params = { name: canonical };
  PARSERS[type]?.(dict, [...context, type], params);
  return params;
}

const FORMATS = new Set([
  "raw",
  "pkcs8",
  "spki",
  "jwk",
  "raw-public",
  "raw-private",
  "raw-seed",
  "raw-secret",
]);

function formatOf(value: string): Format {
  if (!FORMATS.has(value))
    throw typeError(`Invalid keyFormat argument: ${value}`);
  return value as Format;
}

function usageMask(usages: Array<string>): number {
  let mask = 0;
  for (const usage of usages) {
    const index = USAGES.indexOf(usage);
    if (index === -1) throw typeError("Invalid keyUsages argument");
    mask |= 1 << index;
  }
  return mask;
}

type KeySlot = { data: KeyData; algorithm?: object; usages?: Array<string> };

const keys = slotted<KeySlot>();

function keyOf(value: unknown): KeyData | undefined {
  return isObject(value) ? keys.slots.get(value)?.data : undefined;
}

function algorithmObject(data: KeyData): object {
  const { name, hash, length, namedCurve, modulusLength, publicExponent } =
    data.algorithm;
  const result: Record<string, unknown> = { name };
  if (hash != null) result.hash = { name: hash };
  if (length != null) result.length = length;
  if (namedCurve != null) result.namedCurve = namedCurve;
  if (modulusLength != null) result.modulusLength = modulusLength;
  if (publicExponent != null)
    result.publicExponent = Uint8Array.from(publicExponent);
  return result;
}

export class CryptoKey {
  constructor() {
    throw new TypeError("Illegal constructor");
  }

  get type(): string {
    return keys.slot(this).data.type;
  }

  get extractable(): boolean {
    return keys.slot(this).data.isExtractable;
  }

  get algorithm(): object {
    const slot = keys.slot(this);
    slot.algorithm ??= algorithmObject(slot.data);
    return slot.algorithm;
  }

  get usages(): Array<string> {
    const slot = keys.slot(this);
    slot.usages ??= usageNames(slot.data.usages);
    return slot.usages;
  }
}

idl(CryptoKey);

function createKey(data: KeyData): CryptoKey {
  const key = Object.create(CryptoKey.prototype) as CryptoKey;
  keys.slots.set(key, { data });
  return key;
}

function keyArgument(value: unknown, position: number): KeyData {
  return (
    keyOf(value) ??
    (() => {
      throw typeError(`parameter ${position} is not of type 'CryptoKey'.`);
    })()
  );
}

function assertUsable(key: KeyData, params: Params, usage: number): void {
  if (key.algorithm.name !== params.name)
    invalidAccess("key.algorithm does not match that of operation");
  if ((key.usages & usage) === 0)
    invalidAccess("key.usages does not permit this operation");
}

function familyOf(name: string): Family {
  const family = FAMILIES[name];
  if (family == null) throw new DOMException("", "OperationError");
  return family;
}

function checkCreated(key: KeyData): void {
  if (key.type !== "public" && key.usages === 0)
    throw new DOMException(
      "Usages cannot be empty when creating a key.",
      "SyntaxError",
    );
}

function importKeyData(
  format: Format,
  data: Uint8Array | Jwk,
  params: Params,
  isExtractable: boolean,
  usages: number,
): CryptoKey {
  const key = familyOf(params.name).import(
    format,
    data,
    params,
    isExtractable,
    usages,
  );
  checkCreated(key);
  return createKey(key);
}

function exportKeyData(format: Format, key: KeyData): ArrayBuffer | Jwk {
  const result = familyOf(key.algorithm.name).export(format, key);
  return result instanceof Uint8Array ? copy(result) : result;
}

function parseJwkBytes(bytes: Uint8Array): Jwk {
  let value: unknown;
  try {
    value = parseJson(decoder.decode(bytes));
  } catch {
    value = null;
  }
  if (!isObject(value) || Array.isArray(value))
    dataError("JWK input could not be parsed to a JSON dictionary");
  return value as Jwk;
}

const REQUIRED: Record<string, number> = {
  decrypt: 3,
  deriveBits: 2,
  deriveKey: 5,
  digest: 2,
  encrypt: 3,
  exportKey: 2,
  generateKey: 3,
  importKey: 5,
  sign: 3,
  unwrapKey: 7,
  verify: 4,
  wrapKey: 4,
  encapsulateKey: 5,
  encapsulateBits: 2,
  decapsulateKey: 6,
  decapsulateBits: 3,
  getPublicKey: 2,
};

const subtles = new WeakSet<object>();

function failure(method: string, error: unknown): unknown {
  if (!(error instanceof Rejection)) return error;
  const message = `Failed to execute '${method}' on 'SubtleCrypto': ${error.message}`;
  return error.name === "TypeError"
    ? new TypeError(message)
    : new DOMException(message, error.name);
}

function later(settle: () => void): void {
  const schedule: unknown = Reflect.get(globalThis, "setTimeout");
  if (typeof schedule === "function")
    Reflect.apply(schedule, globalThis, [settle, 0]);
  else queueMicrotask(settle);
}

function run<T>(
  method: string,
  self: unknown,
  args: Array<unknown>,
  body: (defer: () => void) => T,
): T | Promise<T> {
  const state = { isDeferred: false };
  let outcome: { value: T } | { error: unknown };
  try {
    if (!isObject(self) || !subtles.has(self))
      throw typeError("Illegal invocation");
    const required = REQUIRED[method] ?? 0;
    if (args.length < required)
      throw typeError(
        `${required} argument${required === 1 ? "" : "s"} required, but only ${args.length} present.`,
      );
    outcome = {
      value: body(() => {
        state.isDeferred = true;
      }),
    };
  } catch (error) {
    outcome = { error: failure(method, error) };
  }
  const settled = outcome;
  if (!state.isDeferred) {
    if ("value" in settled) return settled.value;
    throw settled.error;
  }
  return new Promise<T>((resolve, reject) => {
    later(() => {
      if ("value" in settled) resolve(settled.value);
      else reject(settled.error);
    });
  });
}

function toPublic(result: KeyData | Pair): CryptoKey | CryptoKeyPair {
  if (!("privateKey" in result)) {
    checkCreated(result);
    return createKey(result);
  }
  checkCreated(result.privateKey);
  return {
    privateKey: createKey(result.privateKey),
    publicKey: createKey(result.publicKey),
  };
}

type CryptoKeyPair = { privateKey: CryptoKey; publicKey: CryptoKey };

function crypt(
  method: "encrypt" | "decrypt",
  usage: number,
  args: Array<unknown>,
): () => ArrayBuffer {
  return () => {
    const algorithm = identifier(args[0]);
    const key = keyArgument(args[1], 2);
    const data = bufferSource(args[2]);
    const params = normalize(algorithm, method);
    const bytes = snapshot(data);
    assertUsable(key, params, usage);
    const operation = familyOf(params.name)[method];
    if (operation == null) throw new DOMException("", "NotSupportedError");
    return copy(operation(params, key, bytes));
  };
}

export class SubtleCrypto {
  static supports(...args: Array<unknown>): boolean {
    if (args.length < 2)
      throw new TypeError(
        `Failed to execute 'supports' on 'SubtleCrypto': 2 arguments required, but only ${args.length} present.`,
      );
    return isSupported(idlString(args[0]), args[1], args[2]);
  }

  constructor() {
    throw new TypeError("Illegal constructor");
  }

  async decrypt(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("decrypt", this, args, crypt("decrypt", DECRYPT, args));
  }

  async deriveBits(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("deriveBits", this, args, (defer) => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const length = optionalLength(args[2]);
      const params = normalize(algorithm, "deriveBits");
      assertUsable(key, params, DERIVE_BITS);
      if (params.name === "PBKDF2") defer();
      const derive = familyOf(params.name).deriveBits;
      if (derive == null) throw new DOMException("", "NotSupportedError");
      const { value } = derive(params, key, length, 0);
      if (!isArrayBuffer(value)) throw new DOMException("", "OperationError");
      return copy(new Uint8Array(value));
    });
  }

  async deriveKey(...args: Array<unknown>): Promise<CryptoKey> {
    return run("deriveKey", this, args, (defer) => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const derivedType = identifier(args[2]);
      const isExtractable = Boolean(args[3]);
      const usages = usageMask(sequence(args[4]));
      const params = normalize(algorithm, "deriveBits");
      const importParams = normalize(derivedType, "importKey");
      const lengthParams = normalize(derivedType, "get key length");
      assertUsable(key, params, DERIVE_KEY);
      if (params.name === "PBKDF2") defer();
      const length =
        familyOf(lengthParams.name).keyLength?.(lengthParams) ?? null;
      const derive = familyOf(params.name).deriveBits;
      const target = familyOf(importParams.name).importSecret;
      if (derive == null || target == null)
        throw new DOMException("", "NotSupportedError");
      const derived = derive(params, key, length, modeOf(isExtractable));
      const created = target(
        importParams,
        derived.size,
        () => handleOf(derived.value, isExtractable),
        isExtractable,
        usages,
      );
      checkCreated(created);
      return createKey(created);
    });
  }

  async digest(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("digest", this, args, () => {
      const algorithm = identifier(args[0]);
      const data = bufferSource(args[1]);
      const params = normalize(algorithm, "digest");
      return copy(digest(params.name, snapshot(data)));
    });
  }

  async encrypt(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("encrypt", this, args, crypt("encrypt", ENCRYPT, args));
  }

  async exportKey(...args: Array<unknown>): Promise<ArrayBuffer | Jwk> {
    return run("exportKey", this, args, () => {
      const format = formatOf(idlString(args[0]));
      const key = keyArgument(args[1], 2);
      const { name } = key.algorithm;
      if (ALGORITHMS[name]?.exportKey == null)
        throw new Rejection(
          "NotSupportedError",
          `${name}: Unsupported operation: exportKey`,
        );
      if (!key.isExtractable)
        throw new Rejection("InvalidAccessError", "key is not extractable");
      return exportKeyData(format, key);
    });
  }

  async generateKey(
    ...args: Array<unknown>
  ): Promise<CryptoKey | CryptoKeyPair> {
    return run("generateKey", this, args, (defer) => {
      const algorithm = identifier(args[0]);
      const isExtractable = Boolean(args[1]);
      const usages = usageMask(sequence(args[2]));
      const params = normalize(algorithm, "generateKey");
      if (params.modulusLength != null) defer();
      const generate = familyOf(params.name).generate;
      if (generate == null) throw new DOMException("", "NotSupportedError");
      return toPublic(generate(params, isExtractable, usages));
    });
  }

  async importKey(...args: Array<unknown>): Promise<CryptoKey> {
    return run("importKey", this, args, () => {
      const rawFormat = idlString(args[0]);
      const keyData = keyDataArgument(args[1]);
      const algorithm = identifier(args[2]);
      const isExtractable = Boolean(args[3]);
      const usageList = sequence(args[4]);
      const format = formatOf(rawFormat);
      const usages = usageMask(usageList);
      const params = normalize(algorithm, "importKey");
      const isJwk = format === "jwk";
      if (!isJwk && !(keyData instanceof Uint8Array))
        throw typeError("Key data must be a BufferSource for non-JWK formats");
      if (isJwk && keyData instanceof Uint8Array)
        throw typeError("Key data must be an object for JWK import");
      const data = keyData instanceof Uint8Array ? snapshot(keyData) : keyData;
      return importKeyData(format, data, params, isExtractable, usages);
    });
  }

  async sign(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("sign", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const data = bufferSource(args[2]);
      const params = normalize(algorithm, "sign");
      const bytes = snapshot(data);
      assertUsable(key, params, SIGN);
      const sign = familyOf(params.name).sign;
      if (sign == null) throw new DOMException("", "NotSupportedError");
      return copy(sign(params, key, bytes));
    });
  }

  async encapsulateKey(...args: Array<unknown>): Promise<EncapsulatedKey> {
    return run("encapsulateKey", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const sharedAlgorithm = identifier(args[2]);
      const isExtractable = Boolean(args[3]);
      const usages = usageMask(sequence(args[4]));
      const params = normalize(algorithm, "encapsulate");
      const importParams = normalize(sharedAlgorithm, "importKey");
      assertUsable(key, params, ENCAPSULATE_KEY);
      const [ciphertext, shared] = encapsulate(
        key,
        importParams,
        isExtractable,
      );
      return {
        ciphertext,
        sharedKey: sharedKey(importParams, shared, isExtractable, usages),
      };
    });
  }

  async encapsulateBits(...args: Array<unknown>): Promise<EncapsulatedBits> {
    return run("encapsulateBits", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const params = normalize(algorithm, "encapsulate");
      assertUsable(key, params, ENCAPSULATE_BITS);
      const [ciphertext, shared] = encapsulate(key, null, false);
      if (!isArrayBuffer(shared)) throw new DOMException("", "OperationError");
      return { ciphertext, sharedKey: shared };
    });
  }

  async decapsulateKey(...args: Array<unknown>): Promise<CryptoKey> {
    return run("decapsulateKey", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const ciphertext = bufferSource(args[2]);
      const sharedAlgorithm = identifier(args[3]);
      const isExtractable = Boolean(args[4]);
      const usages = usageMask(sequence(args[5]));
      const params = normalize(algorithm, "decapsulate");
      const importParams = normalize(sharedAlgorithm, "importKey");
      const bytes = snapshot(ciphertext);
      assertUsable(key, params, DECAPSULATE_KEY);
      const shared = decapsulate(key, bytes, importParams, isExtractable);
      return sharedKey(importParams, shared, isExtractable, usages);
    });
  }

  async decapsulateBits(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("decapsulateBits", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const ciphertext = bufferSource(args[2]);
      const params = normalize(algorithm, "decapsulate");
      const bytes = snapshot(ciphertext);
      assertUsable(key, params, DECAPSULATE_BITS);
      const shared = decapsulate(key, bytes, null, false);
      if (!isArrayBuffer(shared)) throw new DOMException("", "OperationError");
      return shared;
    });
  }

  async getPublicKey(...args: Array<unknown>): Promise<CryptoKey> {
    return run("getPublicKey", this, args, () => {
      const key = keyArgument(args[0], 1);
      const usages = usageMask(sequence(args[1]));
      const family = familyOf(key.algorithm.name);
      if (family.publicOf == null || family.publicUsages == null)
        throw new Rejection(
          "NotSupportedError",
          "getPublicKey can only be called with keys from an asymmetric algorithm",
        );
      if (key.type !== "private")
        throw new Rejection(
          "InvalidAccessError",
          "getPublicKey can only be called with a private key",
        );
      if (usages & ~family.publicUsages)
        throw new DOMException(
          "Cannot create a key using the specified key usages.",
          "SyntaxError",
        );
      return createKey({
        type: "public",
        isExtractable: true,
        algorithm: key.algorithm,
        usages,
        handle: family.publicOf(key),
      });
    });
  }

  async unwrapKey(...args: Array<unknown>): Promise<CryptoKey> {
    return run("unwrapKey", this, args, () => {
      const rawFormat = idlString(args[0]);
      const wrapped = bufferSource(args[1]);
      const unwrappingKey = keyArgument(args[2], 3);
      const algorithm = identifier(args[3]);
      const keyAlgorithm = identifier(args[4]);
      const isExtractable = Boolean(args[5]);
      const usageList = sequence(args[6]);
      const format = formatOf(rawFormat);
      const usages = usageMask(usageList);
      const params = normalize(algorithm, "unwrapKey");
      const importParams = normalize(keyAlgorithm, "importKey");
      const bytes = snapshot(wrapped);
      assertUsable(unwrappingKey, params, UNWRAP_KEY);
      const operation = familyOf(params.name).decrypt;
      if (operation == null) throw new DOMException("", "NotSupportedError");
      const decrypted = operation(params, unwrappingKey, bytes);
      const data = format === "jwk" ? parseJwkBytes(decrypted) : decrypted;
      return importKeyData(format, data, importParams, isExtractable, usages);
    });
  }

  async verify(...args: Array<unknown>): Promise<boolean> {
    return run("verify", this, args, () => {
      const algorithm = identifier(args[0]);
      const key = keyArgument(args[1], 2);
      const signature = bufferSource(args[2]);
      const data = bufferSource(args[3]);
      const params = normalize(algorithm, "verify");
      const signatureBytes = snapshot(signature);
      const bytes = snapshot(data);
      assertUsable(key, params, VERIFY);
      const verify = familyOf(params.name).verify;
      if (verify == null) throw new DOMException("", "NotSupportedError");
      return verify(params, key, signatureBytes, bytes);
    });
  }

  async wrapKey(...args: Array<unknown>): Promise<ArrayBuffer> {
    return run("wrapKey", this, args, () => {
      const rawFormat = idlString(args[0]);
      const key = keyArgument(args[1], 2);
      const wrappingKey = keyArgument(args[2], 3);
      const algorithm = identifier(args[3]);
      const format = formatOf(rawFormat);
      const params = normalize(algorithm, "wrapKey");
      assertUsable(wrappingKey, params, WRAP_KEY);
      const { name } = key.algorithm;
      if (ALGORITHMS[name]?.exportKey == null)
        throw new DOMException(
          `${name}: Unsupported operation: exportKey`,
          "NotSupportedError",
        );
      if (!key.isExtractable) invalidAccess("key is not extractable");
      const exported = familyOf(name).export(format, key);
      const bytes =
        exported instanceof Uint8Array
          ? exported
          : encoder.encode(stringify(exported));
      const operation = familyOf(params.name).encrypt;
      if (operation == null) throw new DOMException("", "NotSupportedError");
      return copy(operation(params, wrappingKey, bytes));
    });
  }
}

for (const [name, length] of Object.entries(REQUIRED)) {
  const method: unknown = Reflect.get(SubtleCrypto.prototype, name);
  if (typeof method === "function")
    Object.defineProperty(method, "length", { value: length });
}

Object.defineProperty(Reflect.get(SubtleCrypto, "supports"), "length", {
  value: 2,
});

idl(SubtleCrypto);

type EncapsulatedKey = { ciphertext: ArrayBuffer; sharedKey: CryptoKey };
type EncapsulatedBits = { ciphertext: ArrayBuffer; sharedKey: ArrayBuffer };

function sharedMode(
  importParams: Params | null,
  isExtractable: boolean,
): number {
  return importParams != null &&
    familyOf(importParams.name).importSecret != null
    ? modeOf(isExtractable)
    : 0;
}

function encapsulate(
  key: KeyData,
  importParams: Params | null,
  isExtractable: boolean,
): [ArrayBuffer, ArrayBuffer | KeyHandle] {
  const operation = familyOf(key.algorithm.name).encapsulate;
  if (operation == null) throw new DOMException("", "NotSupportedError");
  return operation(key, sharedMode(importParams, isExtractable));
}

function decapsulate(
  key: KeyData,
  ciphertext: Uint8Array,
  importParams: Params | null,
  isExtractable: boolean,
): ArrayBuffer | KeyHandle {
  const operation = familyOf(key.algorithm.name).decapsulate;
  if (operation == null) throw new DOMException("", "NotSupportedError");
  return operation(key, ciphertext, sharedMode(importParams, isExtractable));
}

function sharedKey(
  params: Params,
  shared: ArrayBuffer | KeyHandle,
  isExtractable: boolean,
  usages: number,
): CryptoKey {
  if (!isArrayBuffer(shared)) {
    const target = familyOf(params.name).importSecret;
    if (target == null) throw new DOMException("", "NotSupportedError");
    const created = target(params, 32, () => shared, isExtractable, usages);
    checkCreated(created);
    return createKey(created);
  }
  const bytes = new Uint8Array(shared);
  return importKeyData("raw-secret", bytes, params, isExtractable, usages);
}

const OPERATIONS = new Set([
  "encrypt",
  "decrypt",
  "sign",
  "verify",
  "digest",
  "generateKey",
  "deriveKey",
  "deriveBits",
  "importKey",
  "exportKey",
  "wrapKey",
  "unwrapKey",
  "encapsulateKey",
  "encapsulateBits",
  "decapsulateKey",
  "decapsulateBits",
  "getPublicKey",
]);

function attempt<T>(body: () => T): T | null {
  try {
    return body();
  } catch {
    return null;
  }
}

function lengthArgument(value: unknown): number | null | undefined {
  if (value == null) return null;
  if (typeof value !== "number") return undefined;
  return Number.isSafeInteger(value) && value >= 0 && value <= 0xff_ff_ff_ff
    ? value
    : undefined;
}

function exponentValue(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) value = value * 256 + byte;
  return bytes.length > 4 ? -1 : value;
}

function isCipherSupported(params: Params): boolean {
  const { name, iv, tagLength, counter, length = 0 } = params;
  if (name === "AES-CBC") return iv?.length === 16;
  if (name === "AES-CTR")
    return counter?.length === 16 && length > 0 && length <= 128;
  if (name === "AES-GCM")
    return tagLength == null || TAG_LENGTHS.has(tagLength);
  if (name === "ChaCha20-Poly1305")
    return iv?.length === 12 && (tagLength ?? 128) === 128;
  return true;
}

function isGenerateSupported(params: Params): boolean {
  const { name, length, modulusLength } = params;
  if (name.startsWith("AES-")) return length === 128 || length === 256;
  if (name === "HMAC") return length !== 0;
  if (modulusLength == null) return true;
  const exponent = exponentValue(params.publicExponent ?? new Uint8Array(0));
  return (
    modulusLength % 8 === 0 &&
    modulusLength >= 256 &&
    modulusLength <= 8192 &&
    (exponent === 3 || exponent === 65_537)
  );
}

function isDeriveSupported(params: Params, length: number | null): boolean {
  const { name, iterations = 0 } = params;
  const isWhole = length != null && length % 8 === 0;
  if (name === "HKDF") return isWhole;
  if (name === "PBKDF2") return isWhole && iterations > 0;
  if (name === "X25519") return length == null || length <= 256;
  return true;
}

const SUPPORT: Record<
  string,
  (params: Params, length: number | null) => boolean
> = {
  encrypt: isCipherSupported,
  decrypt: isCipherSupported,
  wrapKey: isCipherSupported,
  unwrapKey: isCipherSupported,
  generateKey: isGenerateSupported,
  deriveBits: isDeriveSupported,
  sign: (params) => (params.context?.length ?? 0) <= 255,
  verify: (params) => (params.context?.length ?? 0) <= 255,
  getPublicKey: (params) => FAMILIES[params.name]?.publicOf != null,
};

const TARGETS: Record<string, Op> = {
  encapsulateKey: "encapsulate",
  encapsulateBits: "encapsulate",
  decapsulateKey: "decapsulate",
  decapsulateBits: "decapsulate",
  getPublicKey: "exportKey",
};

const FALLBACKS: Record<string, Op> = {
  wrapKey: "encrypt",
  unwrapKey: "decrypt",
};

function isAlgorithmSupported(
  op: string,
  algorithm: unknown,
  length: number | null,
): boolean {
  const id = isObject(algorithm) ? algorithm : String(algorithm);
  const target = TARGETS[op] ?? (op as Op);
  const fallback = FALLBACKS[op];
  const params =
    attempt(() => normalize(id, target)) ??
    (fallback == null ? null : attempt(() => normalize(id, fallback)));
  if (params == null) return false;
  return SUPPORT[op]?.(params, length) ?? true;
}

function isAdditionalSupported(
  op: string,
  additional: object | string,
): boolean {
  if (op === "deriveKey" || op === "unwrapKey")
    return isAlgorithmSupported("importKey", additional, null);
  if (op === "wrapKey")
    return isAlgorithmSupported("exportKey", additional, null);
  if (op === "encapsulateKey" || op === "decapsulateKey")
    return attempt(() => normalize(additional, "importKey")) != null;
  return true;
}

function isSupported(op: string, algorithm: unknown, extra: unknown): boolean {
  if (!OPERATIONS.has(op)) return false;
  if (extra == null || (typeof extra !== "string" && !isObject(extra))) {
    const length = lengthArgument(extra);
    return (
      op !== "deriveKey" &&
      length !== undefined &&
      isAlgorithmSupported(op, algorithm, length)
    );
  }
  if (!isAdditionalSupported(op, extra)) return false;
  if (op !== "deriveKey") return isAlgorithmSupported(op, algorithm, null);
  const lengthParams = attempt(() => normalize(extra, "get key length"));
  if (lengthParams == null) return false;
  const length = attempt(
    () => familyOf(lengthParams.name).keyLength?.(lengthParams) ?? null,
  );
  return (
    length != null && isAlgorithmSupported("deriveBits", algorithm, length)
  );
}

function optionalLength(value: unknown): number | null {
  if (value == null) return null;
  const number = Number(value);
  if (Number.isNaN(number))
    throw typeError("Value is not of type 'unsigned long'.");
  if (!Number.isFinite(number))
    throw typeError("Value is infinite and not of type 'unsigned long'.");
  const truncated = Math.trunc(number);
  if (truncated < 0 || truncated > 0xff_ff_ff_ff)
    throw typeError("Value is outside the 'unsigned long' value range.");
  return truncated;
}

function handleOf(
  value: ArrayBuffer | KeyHandle,
  isExtractable: boolean,
): KeyHandle {
  if (!isArrayBuffer(value)) return value;
  const [handle] = call(
    "import",
    [new Uint8Array(value)],
    [modeOf(isExtractable)],
  );
  if (handle == null || isArrayBuffer(handle))
    throw new DOMException("", "OperationError");
  return handle;
}

export function createSubtle(): SubtleCrypto {
  const subtle = Object.create(SubtleCrypto.prototype) as SubtleCrypto;
  subtles.add(subtle);
  return subtle;
}

const TYPES = ["secret", "public", "private"] as const;
const KEY_NAMES = Object.keys(FAMILIES);
const HASHES = ["SHA-1", "SHA-256", "SHA-384", "SHA-512"];
const CURVE_NAMES = ["P-256", "P-384", "P-521"];

registerHostType({
  name: "CryptoKey",
  matches: (value) => keys.slots.has(value),
  clone: (value) => {
    const { data } = keys.slot(value);
    const {
      name,
      hash,
      length = -1,
      namedCurve,
      modulusLength = -1,
      publicExponent: exponent = new Uint8Array(0),
    } = data.algorithm;
    const [sealed] = call("seal", [data.handle]);
    if (!isArrayBuffer(sealed)) throw new DOMException("", "DataCloneError");
    return [
      TYPES.indexOf(data.type),
      data.isExtractable ? 1 : 0,
      data.usages,
      KEY_NAMES.indexOf(name),
      length,
      hash == null ? -1 : HASHES.indexOf(hash),
      namedCurve == null ? -1 : CURVE_NAMES.indexOf(namedCurve),
      modulusLength,
      exponent.length,
      ...exponent,
      data.spki?.length ?? 0,
      ...(data.spki ?? []),
      ...new Uint8Array(sealed),
    ];
  },
  create: (values) => {
    const [type = 0, isExtractable = 0, usages = 0, name = 0, length = -1] =
      values;
    const [hash = -1, curve = -1, modulusLength = -1, exponentLength = 0] =
      values.slice(5, 9);
    const exponent = Uint8Array.from(values.slice(9, 9 + exponentLength));
    const spkiAt = 9 + exponentLength;
    const spkiLength = values[spkiAt] ?? 0;
    const spki = Uint8Array.from(
      values.slice(spkiAt + 1, spkiAt + 1 + spkiLength),
    );
    const sealed = Uint8Array.from(values.slice(spkiAt + 1 + spkiLength));
    const [handle] = call("unseal", [sealed]);
    if (handle == null || isArrayBuffer(handle))
      throw new DOMException("", "DataCloneError");
    const algorithm: KeyData["algorithm"] = { name: KEY_NAMES[name] ?? "" };
    if (hash >= 0) algorithm.hash = HASHES[hash];
    if (length >= 0) algorithm.length = length;
    if (curve >= 0) algorithm.namedCurve = CURVE_NAMES[curve];
    if (modulusLength >= 0) {
      algorithm.modulusLength = modulusLength;
      algorithm.publicExponent = exponent;
    }
    return createKey({
      type: TYPES[type] ?? "secret",
      isExtractable: isExtractable === 1,
      algorithm,
      usages,
      handle,
      spki: spkiLength > 0 ? spki : undefined,
    });
  },
});
