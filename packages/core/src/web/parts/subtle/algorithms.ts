import type { KeyHandle, SubtleArgument, SubtleBackend } from "#host";
import { DOMException } from "#web/events";
import { isArrayBuffer } from "#web/subtle-backend";
import type { Curve, Rsa } from "./der.ts";
import type { Jwk } from "./jwk.ts";
import {
  concat,
  CURVES,
  decodePoint,
  ecPkcs8,
  ecSpki,
  encodePoint,
  fromBigInt,
  hasRsaParams,
  isOnCurve,
  isValidRsa,
  modulusBits,
  multiplyBase,
  OID,
  okpPkcs8,
  okpSpki,
  parseEcPkcs8,
  parseEcSpki,
  parseOkpPkcs8,
  parsePkcs8,
  parseRsaPrivate,
  parseRsaPublic,
  parseSeedPkcs8,
  parseSizedSpki,
  parseSpki,
  rsaPkcs8,
  rsaSpki,
  seedPkcs8,
  toBigInt,
} from "./der.ts";
import {
  dataError,
  getBigInteger,
  getBytes,
  getSized,
  getString,
  hasMember,
  optionalString,
  readJwk,
  verifyAlg,
  writeJwk,
} from "./jwk.ts";

export const ENCRYPT = 1;
export const DECRYPT = 2;
export const SIGN = 4;
export const VERIFY = 8;
export const DERIVE_KEY = 16;
export const DERIVE_BITS = 32;
export const WRAP_KEY = 64;
export const UNWRAP_KEY = 128;
export const ENCAPSULATE_KEY = 256;
export const ENCAPSULATE_BITS = 512;
export const DECAPSULATE_KEY = 1024;
export const DECAPSULATE_BITS = 2048;

type KeyType = "secret" | "public" | "private";

type KeyAlgorithm = {
  name: string;
  length?: number | undefined;
  hash?: string | undefined;
  namedCurve?: string | undefined;
  modulusLength?: number | undefined;
  publicExponent?: Uint8Array | undefined;
};

export type KeyData = {
  type: KeyType;
  isExtractable: boolean;
  algorithm: KeyAlgorithm;
  usages: number;
  handle: KeyHandle;
  spki?: Uint8Array | undefined;
};

export type Pair = { privateKey: KeyData; publicKey: KeyData };

export type Params = KeyAlgorithm & {
  iv?: Uint8Array | undefined;
  additionalData?: Uint8Array | undefined;
  tagLength?: number | undefined;
  counter?: Uint8Array | undefined;
  label?: Uint8Array | undefined;
  saltLength?: number | undefined;
  public?: KeyData | undefined;
  salt?: Uint8Array | undefined;
  info?: Uint8Array | undefined;
  iterations?: number | undefined;
  context?: Uint8Array | undefined;
};

export type Format =
  | "raw"
  | "pkcs8"
  | "spki"
  | "jwk"
  | "raw-public"
  | "raw-private"
  | "raw-seed"
  | "raw-secret";

type Derived = { value: ArrayBuffer | KeyHandle; size: number };

type Make = (bits: number) => KeyHandle;

type Argument = Uint8Array | ArrayBuffer | string | number | KeyHandle;

export type Family = {
  generate?: (
    params: Params,
    isExtractable: boolean,
    usages: number,
  ) => KeyData | Pair;
  import: (
    format: Format,
    data: Uint8Array | Jwk,
    params: Params,
    isExtractable: boolean,
    usages: number,
  ) => KeyData;
  importSecret?: (
    params: Params,
    size: number,
    make: Make,
    isExtractable: boolean,
    usages: number,
  ) => KeyData;
  export: (format: Format, key: KeyData) => Uint8Array | Jwk;
  encrypt?: (params: Params, key: KeyData, data: Uint8Array) => Uint8Array;
  decrypt?: (params: Params, key: KeyData, data: Uint8Array) => Uint8Array;
  sign?: (params: Params, key: KeyData, data: Uint8Array) => Uint8Array;
  verify?: (
    params: Params,
    key: KeyData,
    signature: Uint8Array,
    data: Uint8Array,
  ) => boolean;
  deriveBits?: (
    params: Params,
    key: KeyData,
    length: number | null,
    mode: number,
  ) => Derived;
  keyLength?: (params: Params) => number | null;
  publicUsages?: number;
  publicOf?: (key: KeyData) => KeyHandle;
  encapsulate?: (
    key: KeyData,
    mode: number,
  ) => [ciphertext: ArrayBuffer, shared: ArrayBuffer | KeyHandle];
  decapsulate?: (
    key: KeyData,
    ciphertext: Uint8Array,
    mode: number,
  ) => ArrayBuffer | KeyHandle;
};

const state: { backend: SubtleBackend | null } = { backend: null };

export function setBackend(next: SubtleBackend): void {
  state.backend = next;
}

function fail(name: string, message = ""): never {
  throw new DOMException(message, name);
}

function operationError(message = ""): never {
  fail("OperationError", message);
}

function unexpected(): never {
  operationError("Something unexpected happened...");
}

export function copy(bytes: Uint8Array): ArrayBuffer {
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out.buffer;
}

export function call(
  op: string,
  args: Array<Argument>,
  outputs?: Array<number>,
): Array<ArrayBuffer | KeyHandle> {
  const { backend } = state;
  if (backend == null) unexpected();
  const converted: Array<SubtleArgument> = args.map((arg) =>
    arg instanceof Uint8Array ? copy(arg) : arg,
  );
  try {
    return backend(op, converted, outputs);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!message.startsWith("SubtleError:")) throw error;
    const rest = message.slice("SubtleError:".length);
    const colon = rest.indexOf(":");
    return colon === -1
      ? fail(rest)
      : fail(rest.slice(0, colon), rest.slice(colon + 1));
  }
}

function bytesOf(op: string, ...args: Array<Argument>): Uint8Array {
  const [result] = call(op, args);
  if (!isArrayBuffer(result)) unexpected();
  return new Uint8Array(result);
}

function handleOf(op: string, args: Array<Argument>, mode: number): KeyHandle {
  const [result] = call(op, args, [mode]);
  if (result == null || isArrayBuffer(result)) unexpected();
  return result;
}

function isTrue(op: string, ...args: Array<Argument>): boolean {
  return bytesOf(op, ...args)[0] === 1;
}

function derived(
  op: string,
  args: Array<Argument>,
  mode: number,
  size: number,
): Derived {
  const [value] = call(op, args, [mode]);
  if (value == null) unexpected();
  return { value, size };
}

function sliced(source: Derived, bits: number, mode: number): Derived {
  return derived("slice", [source.value, bits], mode, Math.ceil(bits / 8));
}

export function modeOf(isExtractable: boolean): number {
  return isExtractable ? 2 : 1;
}

function checkUsages(allowed: number, usages: number): void {
  if (usages & ~allowed)
    fail("SyntaxError", "Cannot create a key using the specified key usages.");
}

function splitUsages(
  publicAllowed: number,
  privateAllowed: number,
  usages: number,
): [number, number] {
  checkUsages(publicAllowed | privateAllowed, usages);
  return [usages & publicAllowed, usages & privateAllowed];
}

function expectType(key: KeyData, type: KeyType): void {
  if (key.type !== type)
    fail("InvalidAccessError", "The key is not of the expected type");
}

function unsupportedImport(): never {
  fail("NotSupportedError", "Unsupported import key format for algorithm");
}

function unsupportedExport(): never {
  fail("NotSupportedError", "Unsupported export key format for algorithm");
}

function bytesFrom(data: Uint8Array | Jwk): Uint8Array {
  return data instanceof Uint8Array ? data : unexpected();
}

function jwkFrom(data: Uint8Array | Jwk): Jwk {
  return data instanceof Uint8Array ? unexpected() : data;
}

function importBytes(bytes: Uint8Array, isExtractable: boolean): KeyHandle {
  return handleOf("import", [bytes], modeOf(isExtractable));
}

function exportBytes(key: KeyData): Uint8Array {
  return bytesOf("export", key.handle);
}

function truncate(bytes: Uint8Array, bits: number): Uint8Array {
  const out = bytes.slice(0, Math.ceil(bits / 8));
  const rest = bits % 8;
  const last = out.length - 1;
  if (rest !== 0) out[last] = (out[last] ?? 0) & ((0xff << (8 - rest)) & 0xff);
  return out;
}

function isEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (const [index, byte] of a.entries()) difference |= byte ^ (b[index] ?? 0);
  return difference === 0;
}

function hashOf(params: KeyAlgorithm): string {
  return params.hash ?? unexpected();
}

const HASH_BYTES: Record<string, number> = {
  "SHA-1": 20,
  "SHA-256": 32,
  "SHA-384": 48,
  "SHA-512": 64,
};

function blockBits(hash: string): number {
  return hash === "SHA-384" || hash === "SHA-512" ? 1024 : 512;
}

function secret(
  algorithm: KeyAlgorithm,
  isExtractable: boolean,
  usages: number,
  handle: KeyHandle,
): KeyData {
  return { type: "secret", isExtractable, algorithm, usages, handle };
}

export function digest(name: string, data: Uint8Array): Uint8Array {
  return bytesOf("digest", name, data);
}

function aes192(): never {
  operationError("192-bit AES keys are not supported");
}

function aes(
  suffix: string,
  allowed: number,
  cipher: Pick<Family, "encrypt" | "decrypt">,
): Family {
  const name = `AES-${suffix}`;
  const jwkName = (size: number): string =>
    [16, 24, 32].includes(size) ? `A${size * 8}${suffix}` : "";
  const importSecret: Family["importSecret"] = (
    _params,
    size,
    make,
    isExtractable,
    usages,
  ) => {
    checkUsages(allowed, usages);
    if (size === 24) aes192();
    if (size !== 16 && size !== 32)
      dataError("AES key data must be 128 or 256 bits");
    return secret(
      { name, length: size * 8 },
      isExtractable,
      usages,
      make(size * 8),
    );
  };
  const importRaw = (
    bytes: Uint8Array,
    params: Params,
    isExtractable: boolean,
    usages: number,
  ): KeyData =>
    importSecret(
      params,
      bytes.length,
      () => importBytes(bytes, isExtractable),
      isExtractable,
      usages,
    );
  return {
    ...cipher,
    generate(params, isExtractable, usages) {
      checkUsages(allowed, usages);
      const length = params.length ?? 0;
      if (length === 192) aes192();
      if (length !== 128 && length !== 256)
        operationError("AES key length must be 128 or 256 bits");
      const handle = handleOf("random", [length / 8], modeOf(isExtractable));
      return secret({ name, length }, isExtractable, usages, handle);
    },
    importSecret,
    import(format, data, params, isExtractable, usages) {
      if (format === "raw" || format === "raw-secret")
        return importRaw(bytesFrom(data), params, isExtractable, usages);
      if (format !== "jwk") unsupportedImport();
      checkUsages(allowed, usages);
      const jwk = jwkFrom(data);
      readJwk(jwk, isExtractable, usages, "oct");
      const bytes = getBytes(jwk, "k");
      const alg = optionalString(jwk, "alg");
      if (alg !== undefined && alg !== jwkName(bytes.length)) {
        if ([16, 24, 32].some((size) => jwkName(size) === alg))
          dataError(
            'The JWK "k" member did not include the right length of key data for the given algorithm.',
          );
        dataError(
          'The JWK "alg" member was inconsistent with that specified by the Web Crypto call',
        );
      }
      return importRaw(bytes, params, isExtractable, usages);
    },
    export(format, key) {
      if (format === "raw" || format === "raw-secret") return exportBytes(key);
      if (format !== "jwk") unsupportedExport();
      const k = exportBytes(key);
      return writeJwk(jwkName(k.length), key.isExtractable, key.usages, "oct", {
        k,
      });
    },
    keyLength(params) {
      const length = params.length ?? 0;
      if (length === 192) aes192();
      if (length !== 128 && length !== 256)
        operationError("AES key length must be 128 or 256 bits");
      return length;
    },
  };
}

function cbc(op: string) {
  return (params: Params, key: KeyData, data: Uint8Array) => {
    const iv = params.iv ?? unexpected();
    if (iv.length !== 16)
      operationError('The "iv" has an unexpected length -- must be 16 bytes');
    return bytesOf(op, key.handle, iv, data);
  };
}

function ctr(params: Params, key: KeyData, data: Uint8Array): Uint8Array {
  const counter = params.counter ?? unexpected();
  const length = params.length ?? 0;
  if (counter.length !== 16)
    operationError(
      'The "counter" has an unexpected length -- must be 16 bytes',
    );
  if (length === 0 || length > 128)
    operationError('The "length" member must be >= 1 and <= 128');
  if (length === 128) return bytesOf("aes-ctr", key.handle, counter, data);
  const blocks = BigInt(Math.ceil(data.length / 16));
  const space = 1n << BigInt(length);
  if (blocks > space)
    dataError("The input is too large for the counter length.");
  const left = space - (toBigInt(counter) & (space - 1n));
  if (left >= blocks) return bytesOf("aes-ctr", key.handle, counter, data);
  const split = Number(left) * 16;
  const wrapped = Uint8Array.from(counter);
  const whole = Math.floor(length / 8);
  wrapped.fill(0, 16 - whole);
  const rest = length % 8;
  const index = 15 - whole;
  if (rest !== 0)
    wrapped[index] = (wrapped[index] ?? 0) & ((0xff << rest) & 0xff);
  return concat(
    bytesOf("aes-ctr", key.handle, counter, data.subarray(0, split)),
    bytesOf("aes-ctr", key.handle, wrapped, data.subarray(split)),
  );
}

export const TAG_LENGTHS = new Set([32, 64, 96, 104, 112, 120, 128]);

function tagBytes(params: Params): number {
  const tag = params.tagLength ?? 128;
  if (!TAG_LENGTHS.has(tag))
    operationError(
      "The tag length is invalid: Must be 32, 64, 96, 104, 112, 120, or 128 bits",
    );
  return tag / 8;
}

function gcmEncrypt(
  params: Params,
  key: KeyData,
  data: Uint8Array,
): Uint8Array {
  const tag = tagBytes(params);
  const iv = params.iv ?? unexpected();
  if (iv.length === 0) operationError();
  const ad = params.additionalData ?? new Uint8Array(0);
  return bytesOf("aes-gcm-encrypt", key.handle, iv, ad, data).subarray(
    0,
    data.length + tag,
  );
}

function gcmDecrypt(
  params: Params,
  key: KeyData,
  data: Uint8Array,
): Uint8Array {
  const tag = tagBytes(params);
  if (data.length < tag) operationError("The provided data is too small");
  const iv = params.iv ?? unexpected();
  if (iv.length === 0) operationError();
  const ad = params.additionalData ?? new Uint8Array(0);
  if (tag === 16) return bytesOf("aes-gcm-decrypt", key.handle, iv, ad, data);
  const size = data.length - tag;
  const ciphertext = data.subarray(0, size);
  const plaintext = bytesOf(
    "aes-gcm-encrypt",
    key.handle,
    iv,
    ad,
    ciphertext,
  ).subarray(0, size);
  const check = bytesOf("aes-gcm-encrypt", key.handle, iv, ad, plaintext);
  if (!isEqual(check.subarray(size, size + tag), data.subarray(size)))
    operationError();
  return plaintext;
}

function kwWrap(_params: Params, key: KeyData, data: Uint8Array): Uint8Array {
  if (data.length < 16) operationError("The provided data is too small");
  if (data.length % 8 !== 0)
    dataError(
      "The AES-KW input data length is invalid: not a multiple of 8 bytes",
    );
  return bytesOf("aes-kw-wrap", key.handle, data);
}

function kwUnwrap(_params: Params, key: KeyData, data: Uint8Array): Uint8Array {
  if (data.length < 24) operationError("The provided data is too small");
  if (data.length % 8 !== 0)
    dataError(
      "The AES-KW input data length is invalid: not a multiple of 8 bytes",
    );
  return bytesOf("aes-kw-unwrap", key.handle, data);
}

const CIPHER = ENCRYPT | DECRYPT | WRAP_KEY | UNWRAP_KEY;

const HMAC_ALGS: Record<string, string> = {
  "SHA-1": "HS1",
  "SHA-256": "HS256",
  "SHA-384": "HS384",
  "SHA-512": "HS512",
};

const hmacImportSecret: Family["importSecret"] = (
  params,
  size,
  make,
  isExtractable,
  usages,
) => {
  checkUsages(SIGN | VERIFY, usages);
  if (size === 0) dataError("HMAC key data must not be empty");
  let length = size * 8;
  if (params.length != null) {
    if (Math.ceil(params.length / 8) !== size)
      dataError(
        "The optional HMAC key length must be shorter than the key data, and by no more than 7 bits.",
      );
    length = params.length;
  }
  return secret(
    { name: "HMAC", hash: hashOf(params), length },
    isExtractable,
    usages,
    make(length),
  );
};

function hmacSign(_params: Params, key: KeyData, data: Uint8Array): Uint8Array {
  return bytesOf("hmac", hashOf(key.algorithm), key.handle, data);
}

const hmac: Family = {
  generate(params, isExtractable, usages) {
    checkUsages(SIGN | VERIFY, usages);
    const hash = hashOf(params);
    if (params.length === 0) operationError("HMAC key length must not be zero");
    const length = params.length ?? blockBits(hash);
    const size = Math.ceil(length / 8);
    const mode = modeOf(isExtractable);
    const handle =
      length % 8 === 0
        ? handleOf("random", [size], mode)
        : handleOf("slice", [handleOf("random", [size], 1), length], mode);
    return secret(
      { name: "HMAC", hash, length },
      isExtractable,
      usages,
      handle,
    );
  },
  importSecret: hmacImportSecret,
  import(format, data, params, isExtractable, usages) {
    let bytes: Uint8Array;
    if (format === "raw" || format === "raw-secret") bytes = bytesFrom(data);
    else if (format === "jwk") {
      checkUsages(SIGN | VERIFY, usages);
      const jwk = jwkFrom(data);
      readJwk(jwk, isExtractable, usages, "oct");
      bytes = getBytes(jwk, "k");
      verifyAlg(jwk, HMAC_ALGS[hashOf(params)] ?? "");
    } else unsupportedImport();
    return hmacImportSecret(
      params,
      bytes.length,
      (bits) => importBytes(truncate(bytes, bits), isExtractable),
      isExtractable,
      usages,
    );
  },
  export(format, key) {
    if (format === "raw" || format === "raw-secret") return exportBytes(key);
    if (format !== "jwk") unsupportedExport();
    const alg = HMAC_ALGS[hashOf(key.algorithm)] ?? "";
    return writeJwk(alg, key.isExtractable, key.usages, "oct", {
      k: exportBytes(key),
    });
  },
  sign: hmacSign,
  verify(params, key, signature, data) {
    return isEqual(hmacSign(params, key, data), signature);
  },
  keyLength(params) {
    if (params.length === 0)
      throw new TypeError("HMAC key length must not be zero");
    return params.length ?? blockBits(hashOf(params));
  },
};

function kdf(
  name: string,
  deriveBits: NonNullable<Family["deriveBits"]>,
): Family {
  const importSecret: Family["importSecret"] = (
    _params,
    size,
    make,
    isExtractable,
    usages,
  ) => {
    checkUsages(DERIVE_KEY | DERIVE_BITS, usages);
    if (isExtractable)
      fail("SyntaxError", "KDF keys must set extractable=false");
    return secret({ name }, isExtractable, usages, make(size * 8));
  };
  return {
    importSecret,
    import(format, data, params, isExtractable, usages) {
      if (format !== "raw" && format !== "raw-secret") unsupportedImport();
      const bytes = bytesFrom(data);
      return importSecret(
        params,
        bytes.length,
        () => importBytes(bytes, isExtractable),
        isExtractable,
        usages,
      );
    },
    export: unsupportedExport,
    deriveBits,
    keyLength: () => null,
  };
}

function empty(): Derived {
  return { value: new ArrayBuffer(0), size: 0 };
}

const pbkdf2 = kdf("PBKDF2", (params, key, length, mode) => {
  if (length == null)
    operationError(
      "No length was specified for the PBKDF2 Derive Bits operation.",
    );
  if (length % 8 !== 0)
    operationError(
      "Length for PBKDF2 key derivation must be a multiple of 8 bits.",
    );
  if (params.iterations === 0) operationError("PBKDF2 requires iterations > 0");
  if (length === 0) return empty();
  const args = [
    hashOf(params),
    key.handle,
    params.salt ?? unexpected(),
    params.iterations ?? 0,
    length / 8,
  ];
  return derived("pbkdf2", args, mode, length / 8);
});

const hkdf = kdf("HKDF", (params, key, length, mode) => {
  if (length == null)
    operationError(
      "No length was specified for the HKDF Derive Bits operation.",
    );
  if (length % 8 !== 0)
    operationError("The length provided for HKDF is not a multiple of 8 bits.");
  const hash = hashOf(params);
  if (length / 8 > 255 * (HASH_BYTES[hash] ?? 0))
    operationError("The length provided for HKDF is too large.");
  if (length === 0) return empty();
  const args = [
    hash,
    key.handle,
    params.salt ?? unexpected(),
    params.info ?? unexpected(),
    length / 8,
  ];
  return derived("hkdf", args, mode, length / 8);
});

function rsaAlgorithm(name: string, hash: string, rsa: Rsa): KeyAlgorithm {
  return {
    name,
    hash,
    modulusLength: modulusBits(rsa),
    publicExponent: fromBigInt(rsa.e),
  };
}

function exponentOf(bytes: Uint8Array): number | null {
  let value = 0;
  for (const byte of bytes) {
    value = value * 256 + byte;
    if (value > 0xff_ff_ff_ff) return null;
  }
  return value;
}

function spkiOf(key: KeyData): KeyHandle {
  return importBytes(key.spki ?? unexpected(), true);
}

function rsaFromKey(key: KeyData): Rsa {
  const info =
    key.type === "private"
      ? parsePkcs8(exportBytes(key))
      : parseSpki(exportBytes(key));
  if (info == null) unexpected();
  const rsa =
    key.type === "private"
      ? parseRsaPrivate(info.key)
      : parseRsaPublic(info.key);
  return rsa ?? unexpected();
}

function rsa(
  name: string,
  publicAllowed: number,
  privateAllowed: number,
  algs: Record<string, string>,
  operations: Pick<Family, "encrypt" | "decrypt" | "sign" | "verify">,
): Family {
  const create = (
    type: KeyType,
    value: Rsa,
    params: Params,
    isExtractable: boolean,
    usages: number,
  ): KeyData => ({
    type,
    isExtractable,
    algorithm: rsaAlgorithm(name, hashOf(params), value),
    usages,
    handle: importBytes(
      type === "private" ? rsaPkcs8(value) : rsaSpki(value),
      isExtractable,
    ),
    spki: type === "private" ? rsaSpki({ n: value.n, e: value.e }) : undefined,
  });
  return {
    ...operations,
    publicUsages: publicAllowed,
    publicOf: spkiOf,
    generate(params, isExtractable, usages) {
      const [publicUsages, privateUsages] = splitUsages(
        publicAllowed,
        privateAllowed,
        usages,
      );
      const bits = params.modulusLength ?? 0;
      if (bits % 8 !== 0 || bits < 256 || bits > 8192)
        operationError(
          "The modulus length must be a multiple of 8 bits and >= 256 and <= 8192",
        );
      const exponent = exponentOf(params.publicExponent ?? new Uint8Array(0));
      if (exponent !== 3 && exponent !== 65_537)
        operationError('The "publicExponent" must be either 3 or 65537');
      const rounded = bits & ~127;
      if (rounded < 512) operationError();
      const [privateHandle, spki] = call(
        "rsa-generate",
        [rounded, fromBigInt(BigInt(exponent))],
        [modeOf(isExtractable), 0],
      );
      if (privateHandle == null || !isArrayBuffer(spki)) unexpected();
      const spkiBytes = new Uint8Array(spki);
      const info = parseSpki(spkiBytes);
      const value = info == null ? null : parseRsaPublic(info.key);
      if (value == null || isArrayBuffer(privateHandle)) unexpected();
      const algorithm = rsaAlgorithm(name, hashOf(params), value);
      return {
        privateKey: {
          type: "private",
          isExtractable,
          algorithm,
          usages: privateUsages,
          handle: privateHandle,
          spki: spkiBytes,
        },
        publicKey: {
          type: "public",
          isExtractable: true,
          algorithm,
          usages: publicUsages,
          handle: importBytes(spkiBytes, true),
        },
      };
    },
    import(format, data, params, isExtractable, usages) {
      if (format === "pkcs8") {
        checkUsages(privateAllowed, usages);
        const info = parsePkcs8(bytesFrom(data));
        if (info?.oid !== OID.rsa || !hasRsaParams(info.params)) dataError();
        const value = parseRsaPrivate(info.key) ?? dataError();
        return create("private", value, params, isExtractable, usages);
      }
      if (format === "spki") {
        checkUsages(publicAllowed, usages);
        const info = parseSpki(bytesFrom(data));
        if (info?.oid !== OID.rsa || !hasRsaParams(info.params)) dataError();
        const value = parseRsaPublic(info.key) ?? dataError();
        return create("public", value, params, isExtractable, usages);
      }
      if (format !== "jwk") unsupportedImport();
      const jwk = jwkFrom(data);
      readJwk(jwk, isExtractable, usages, "RSA", algs[hashOf(params)] ?? "");
      const n = toBigInt(getBigInteger(jwk, "n"));
      const e = toBigInt(getBigInteger(jwk, "e"));
      if (!hasMember(jwk, "d")) {
        checkUsages(publicAllowed, usages);
        if (!isValidRsa({ n, e })) operationError();
        return create("public", { n, e }, params, isExtractable, usages);
      }
      const [d, p, q, dp, dq, qi] = ["d", "p", "q", "dp", "dq", "qi"].map(
        (member) => toBigInt(getBigInteger(jwk, member)),
      );
      checkUsages(privateAllowed, usages);
      const value = { n, e, d, p, q, dp, dq, qi };
      if (!isValidRsa(value)) dataError();
      return create("private", value, params, isExtractable, usages);
    },
    export(format, key) {
      if (format === "pkcs8") {
        expectType(key, "private");
        return exportBytes(key);
      }
      if (format === "spki") {
        expectType(key, "public");
        return exportBytes(key);
      }
      if (format !== "jwk") unsupportedExport();
      const value = rsaFromKey(key);
      const members: Record<string, Uint8Array> = {};
      for (const [member, number] of Object.entries(value))
        if (typeof number === "bigint") members[member] = fromBigInt(number);
      return writeJwk(
        algs[hashOf(key.algorithm)] ?? "",
        key.isExtractable,
        key.usages,
        "RSA",
        members,
      );
    },
  };
}

function hashed(prefix: string): Record<string, string> {
  return {
    "SHA-1": `${prefix}1`,
    "SHA-256": `${prefix}256`,
    "SHA-384": `${prefix}384`,
    "SHA-512": `${prefix}512`,
  };
}

const INT_MAX = 0x7f_ff_ff_ff;

const rsassa = rsa("RSASSA-PKCS1-v1_5", VERIFY, SIGN, hashed("RS"), {
  sign(_params, key, data) {
    expectType(key, "private");
    return bytesOf("rsassa-sign", hashOf(key.algorithm), key.handle, data);
  },
  verify(_params, key, signature, data) {
    expectType(key, "public");
    const hash = hashOf(key.algorithm);
    return isTrue("rsassa-verify", hash, key.handle, data, signature);
  },
});

const rsaPss = rsa("RSA-PSS", VERIFY, SIGN, hashed("PS"), {
  sign(params, key, data) {
    expectType(key, "private");
    const salt = params.saltLength ?? 0;
    if (salt > INT_MAX) operationError();
    const hash = hashOf(key.algorithm);
    return bytesOf("rsa-pss-sign", hash, key.handle, salt, data);
  },
  verify(params, key, signature, data) {
    expectType(key, "public");
    const salt = params.saltLength ?? 0;
    if (salt > INT_MAX) operationError();
    const hash = hashOf(key.algorithm);
    return isTrue("rsa-pss-verify", hash, key.handle, salt, data, signature);
  },
});

const rsaOaep = rsa(
  "RSA-OAEP",
  ENCRYPT | WRAP_KEY,
  DECRYPT | UNWRAP_KEY,
  {
    "SHA-1": "RSA-OAEP",
    "SHA-256": "RSA-OAEP-256",
    "SHA-384": "RSA-OAEP-384",
    "SHA-512": "RSA-OAEP-512",
  },
  {
    encrypt(params, key, data) {
      expectType(key, "public");
      const label = params.label ?? new Uint8Array(0);
      const hash = hashOf(key.algorithm);
      return bytesOf("rsa-oaep-encrypt", hash, key.handle, label, data);
    },
    decrypt(params, key, data) {
      expectType(key, "private");
      const label = params.label ?? new Uint8Array(0);
      const hash = hashOf(key.algorithm);
      return bytesOf("rsa-oaep-decrypt", hash, key.handle, label, data);
    },
  },
);

function curveOf(algorithm: KeyAlgorithm): Curve {
  return (
    CURVES.find((curve) => curve.name === algorithm.namedCurve) ?? unexpected()
  );
}

const EC_CURVES = new Set(["P-256", "P-384", "P-521"]);

function differentCurve(): never {
  dataError("The imported EC key specifies a different curve than requested");
}

function incorrectCrv(): never {
  dataError(
    'The JWK\'s "crv" member specifies a different curve than requested',
  );
}

function ec(
  name: string,
  publicAllowed: number,
  privateAllowed: number,
  jwkAlg: (curve: Curve) => string,
  operations: Pick<Family, "sign" | "verify" | "deriveBits">,
): Family {
  const create = (
    type: KeyType,
    bytes: Uint8Array,
    curve: Curve,
    isExtractable: boolean,
    usages: number,
    spki?: Uint8Array,
  ): KeyData => ({
    type,
    isExtractable,
    algorithm: { name, namedCurve: curve.name },
    usages,
    handle: importBytes(bytes, isExtractable),
    spki,
  });
  const importJwk = (
    jwk: Jwk,
    curve: Curve,
    isExtractable: boolean,
    usages: number,
  ): KeyData => {
    readJwk(jwk, isExtractable, usages, "EC", jwkAlg(curve));
    const crv = getString(jwk, "crv");
    if (!EC_CURVES.has(crv) || crv !== curve.name) incorrectCrv();
    const isPrivate = hasMember(jwk, "d");
    checkUsages(isPrivate ? privateAllowed : publicAllowed, usages);
    const point = {
      x: toBigInt(getSized(jwk, "x", curve.size)),
      y: toBigInt(getSized(jwk, "y", curve.size)),
    };
    if (!isOnCurve(curve, point)) dataError();
    if (!isPrivate)
      return create(
        "public",
        ecSpki({ curve, point }),
        curve,
        isExtractable,
        usages,
      );
    const d = toBigInt(getSized(jwk, "d", curve.size));
    if (d === 0n || d >= curve.n) operationError();
    const expected = multiplyBase(curve, d);
    if (expected?.x !== point.x || expected.y !== point.y)
      dataError("The imported EC key is invalid");
    const bytes = ecPkcs8({ curve, d, point });
    const spki = ecSpki({ curve, point });
    return create("private", bytes, curve, isExtractable, usages, spki);
  };
  return {
    ...operations,
    publicUsages: publicAllowed,
    publicOf: spkiOf,
    generate(params, isExtractable, usages) {
      const [publicUsages, privateUsages] = splitUsages(
        publicAllowed,
        privateAllowed,
        usages,
      );
      const curve = curveOf(params);
      const [privateHandle, publicHandle] = call(
        "ec-generate",
        [curve.name],
        [modeOf(isExtractable), 2],
      );
      if (
        privateHandle == null ||
        publicHandle == null ||
        isArrayBuffer(privateHandle) ||
        isArrayBuffer(publicHandle)
      )
        unexpected();
      const algorithm = { name, namedCurve: curve.name };
      return {
        privateKey: {
          type: "private",
          isExtractable,
          algorithm,
          usages: privateUsages,
          handle: privateHandle,
          spki: bytesOf("export", publicHandle),
        },
        publicKey: {
          type: "public",
          isExtractable: true,
          algorithm,
          usages: publicUsages,
          handle: publicHandle,
        },
      };
    },
    import(format, data, params, isExtractable, usages) {
      const curve = curveOf(params);
      if (format === "raw" || format === "raw-public") {
        checkUsages(publicAllowed, usages);
        const point = decodePoint(curve, bytesFrom(data)) ?? dataError();
        const bytes = ecSpki({ curve, point });
        return create("public", bytes, curve, isExtractable, usages);
      }
      if (format === "pkcs8") {
        checkUsages(privateAllowed, usages);
        const info = parsePkcs8(bytesFrom(data));
        if (info?.oid !== OID.ec) dataError();
        const value = parseEcPkcs8(info) ?? dataError();
        if (value.curve !== curve) differentCurve();
        const spki = ecSpki({ curve, point: value.point });
        return create(
          "private",
          ecPkcs8(value),
          curve,
          isExtractable,
          usages,
          spki,
        );
      }
      if (format === "spki") {
        checkUsages(publicAllowed, usages);
        const info = parseSpki(bytesFrom(data));
        if (info?.oid !== OID.ec) dataError();
        const value = parseEcSpki(info) ?? dataError();
        if (value.curve !== curve) differentCurve();
        return create("public", ecSpki(value), curve, isExtractable, usages);
      }
      if (format !== "jwk") unsupportedImport();
      return importJwk(jwkFrom(data), curve, isExtractable, usages);
    },
    export(format, key) {
      if (format === "pkcs8") {
        expectType(key, "private");
        return exportBytes(key);
      }
      if (format === "spki") {
        expectType(key, "public");
        return exportBytes(key);
      }
      const isRaw = format === "raw" || format === "raw-public";
      if (isRaw) expectType(key, "public");
      else if (format !== "jwk") unsupportedExport();
      const bytes = exportBytes(key);
      const value =
        key.type === "private"
          ? parseEcPkcs8(parsePkcs8(bytes) ?? unexpected())
          : parseEcSpki(parseSpki(bytes) ?? unexpected());
      if (value == null) unexpected();
      const { curve } = value;
      if (isRaw) return encodePoint(curve, value.point);
      const members: Record<string, Uint8Array | string> = {
        crv: curve.name,
        x: fromBigInt(value.point.x, curve.size),
        y: fromBigInt(value.point.y, curve.size),
      };
      if (value.d != null) members.d = fromBigInt(value.d, curve.size);
      return writeJwk("", key.isExtractable, key.usages, "EC", members);
    },
  };
}

const ecdsa = ec(
  "ECDSA",
  VERIFY,
  SIGN,
  (curve) => (curve.name === "P-521" ? "ES512" : `ES${curve.size * 8}`),
  {
    sign(params, key, data) {
      expectType(key, "private");
      return bytesOf("ecdsa-sign", hashOf(params), key.handle, data);
    },
    verify(params, key, signature, data) {
      expectType(key, "public");
      if (signature.length !== curveOf(key.algorithm).size * 2) return false;
      const hash = hashOf(params);
      return isTrue("ecdsa-verify", hash, key.handle, data, signature);
    },
  },
);

const ecdh = ec("ECDH", 0, DERIVE_KEY | DERIVE_BITS, () => "", {
  deriveBits(params, key, length, mode) {
    expectType(key, "private");
    const peer = params.public ?? unexpected();
    if (peer.type !== "public" || peer.algorithm.namedCurve == null)
      fail(
        "InvalidAccessError",
        "The public parameter for ECDH key derivation is not a public EC key",
      );
    if (peer.algorithm.name !== "ECDH")
      fail(
        "InvalidAccessError",
        "The public parameter for ECDH key derivation must be for ECDH",
      );
    if (peer.algorithm.namedCurve !== key.algorithm.namedCurve)
      fail(
        "InvalidAccessError",
        "The public parameter for ECDH key derivation is for a different named curve",
      );
    const field = curveOf(key.algorithm).size * 8;
    const bits = length ?? field;
    if (bits === 0) return empty();
    if (bits > field)
      operationError(
        `Length specified for ECDH key derivation is too large. Maximum allowed is ${field} bits`,
      );
    const args = [key.handle, peer.handle];
    if (bits === field) return derived("ecdh", args, mode, field / 8);
    return sliced(derived("ecdh", args, 1, field / 8), bits, mode);
  },
});

function okp(
  name: string,
  oid: string,
  publicAllowed: number,
  privateAllowed: number,
  publicOp: string,
  alg: string,
  operations: Pick<Family, "sign" | "verify" | "deriveBits">,
): Family {
  const create = (
    type: KeyType,
    handle: KeyHandle,
    isExtractable: boolean,
    usages: number,
  ): KeyData => ({ type, isExtractable, algorithm: { name }, usages, handle });
  const importJwk = (
    jwk: Jwk,
    isExtractable: boolean,
    usages: number,
  ): KeyData => {
    readJwk(jwk, isExtractable, usages, "OKP");
    if (getString(jwk, "crv") !== name) incorrectCrv();
    const value = alg === "" ? undefined : optionalString(jwk, "alg");
    if (value !== undefined && value !== "EdDSA" && value !== alg)
      dataError(
        'The JWK "alg" member was inconsistent with that specified by the Web Crypto call',
      );
    const isPrivate = hasMember(jwk, "d");
    checkUsages(isPrivate ? privateAllowed : publicAllowed, usages);
    const x = getSized(jwk, "x", 32);
    if (!isPrivate)
      return create(
        "public",
        importBytes(x, isExtractable),
        isExtractable,
        usages,
      );
    const handle = importBytes(getSized(jwk, "d", 32), isExtractable);
    if (!isEqual(bytesOf(publicOp, handle), x)) dataError();
    return create("private", handle, isExtractable, usages);
  };
  return {
    ...operations,
    publicUsages: publicAllowed,
    publicOf: (key) => importBytes(bytesOf(publicOp, key.handle), true),
    generate(_params, isExtractable, usages) {
      const [publicUsages, privateUsages] = splitUsages(
        publicAllowed,
        privateAllowed,
        usages,
      );
      const privateHandle = handleOf("random", [32], modeOf(isExtractable));
      const publicHandle = importBytes(bytesOf(publicOp, privateHandle), true);
      return {
        privateKey: create(
          "private",
          privateHandle,
          isExtractable,
          privateUsages,
        ),
        publicKey: create("public", publicHandle, true, publicUsages),
      };
    },
    import(format, data, _params, isExtractable, usages) {
      if (format === "raw" || format === "raw-public") {
        checkUsages(publicAllowed, usages);
        const bytes = bytesFrom(data);
        if (bytes.length !== 32) dataError(`${name} key data must be 256 bits`);
        return create(
          "public",
          importBytes(bytes, isExtractable),
          isExtractable,
          usages,
        );
      }
      if (format === "pkcs8") {
        checkUsages(privateAllowed, usages);
        const info = parsePkcs8(bytesFrom(data));
        if (info?.oid !== oid) dataError();
        const seed = parseOkpPkcs8(info) ?? dataError();
        return create(
          "private",
          importBytes(seed, isExtractable),
          isExtractable,
          usages,
        );
      }
      if (format === "spki") {
        checkUsages(publicAllowed, usages);
        const info = parseSpki(bytesFrom(data));
        if (info?.oid !== oid) dataError();
        const bytes = parseSizedSpki(info, 32) ?? dataError();
        return create(
          "public",
          importBytes(bytes, isExtractable),
          isExtractable,
          usages,
        );
      }
      if (format !== "jwk") unsupportedImport();
      return importJwk(jwkFrom(data), isExtractable, usages);
    },
    export(format, key) {
      if (format === "raw" || format === "raw-public") {
        expectType(key, "public");
        return exportBytes(key);
      }
      if (format === "pkcs8") {
        expectType(key, "private");
        return okpPkcs8(oid, exportBytes(key));
      }
      if (format === "spki") {
        expectType(key, "public");
        return okpSpki(oid, exportBytes(key));
      }
      if (format !== "jwk") unsupportedExport();
      const members: Record<string, Uint8Array | string> = { crv: name };
      if (key.type === "private") {
        members.d = exportBytes(key);
        members.x = bytesOf(publicOp, key.handle);
      } else members.x = exportBytes(key);
      return writeJwk(alg, key.isExtractable, key.usages, "OKP", members);
    },
  };
}

const ed25519 = okp(
  "Ed25519",
  OID.ed25519,
  VERIFY,
  SIGN,
  "ed25519-public",
  "Ed25519",
  {
    sign(_params, key, data) {
      expectType(key, "private");
      return bytesOf("ed25519-sign", key.handle, data);
    },
    verify(_params, key, signature, data) {
      expectType(key, "public");
      return isTrue("ed25519-verify", key.handle, data, signature);
    },
  },
);

const x25519 = okp(
  "X25519",
  OID.x25519,
  0,
  DERIVE_KEY | DERIVE_BITS,
  "x25519-public",
  "",
  {
    deriveBits(params, key, length, mode) {
      const peer = params.public ?? unexpected();
      if (peer.type !== "public")
        fail(
          "InvalidAccessError",
          "The public parameter for X25519 key derivation is not a public key",
        );
      if (peer.algorithm.name !== "X25519")
        fail(
          "InvalidAccessError",
          "The public parameter for X25519 key derivation must be for X25519",
        );
      if (key.type !== "private") operationError();
      const isWhole = length == null || length === 256;
      const args = [key.handle, peer.handle];
      const full = derived("x25519-derive", args, isWhole ? mode : 1, 32);
      if (isWhole) return full;
      if (length > 256)
        operationError("The length provided for X25519 is too large.");
      return sliced(full, length, mode);
    },
  },
);

type Lattice = {
  name: string;
  oid: string;
  level: number;
  seedSize: number;
  publicSize: number;
  prefix: string;
  publicAllowed: number;
  privateAllowed: number;
};

function lattice(
  spec: Lattice,
  operations: Pick<
    Family,
    "sign" | "verify" | "encapsulate" | "decapsulate"
  > & { check?: (bytes: Uint8Array) => boolean },
): Family {
  const { name, oid, level, seedSize, publicSize, prefix } = spec;
  const { publicAllowed, privateAllowed } = spec;
  const { check = () => true, ...family } = operations;
  const create = (
    type: KeyType,
    handle: KeyHandle,
    isExtractable: boolean,
    usages: number,
  ): KeyData => ({ type, isExtractable, algorithm: { name }, usages, handle });
  const publicBytes = (handle: KeyHandle): Uint8Array =>
    bytesOf(`${prefix}-public`, level, handle);
  const importPublic = (
    bytes: Uint8Array,
    isExtractable: boolean,
    usages: number,
  ): KeyData => {
    checkUsages(publicAllowed, usages);
    if (bytes.length !== publicSize || !check(bytes)) dataError();
    return create(
      "public",
      importBytes(bytes, isExtractable),
      isExtractable,
      usages,
    );
  };
  const importSeed = (
    seed: Uint8Array,
    isExtractable: boolean,
    usages: number,
  ): KeyData => {
    checkUsages(privateAllowed, usages);
    if (seed.length !== seedSize) dataError();
    return create(
      "private",
      importBytes(seed, isExtractable),
      isExtractable,
      usages,
    );
  };
  return {
    ...family,
    publicUsages: publicAllowed,
    publicOf: (key) => importBytes(publicBytes(key.handle), true),
    generate(_params, isExtractable, usages) {
      const [publicUsages, privateUsages] = splitUsages(
        publicAllowed,
        privateAllowed,
        usages,
      );
      const privateHandle = handleOf(
        "random",
        [seedSize],
        modeOf(isExtractable),
      );
      return {
        privateKey: create(
          "private",
          privateHandle,
          isExtractable,
          privateUsages,
        ),
        publicKey: create(
          "public",
          importBytes(publicBytes(privateHandle), true),
          true,
          publicUsages,
        ),
      };
    },
    import(format, data, _params, isExtractable, usages) {
      if (format === "raw-public")
        return importPublic(bytesFrom(data), isExtractable, usages);
      if (format === "raw-seed")
        return importSeed(bytesFrom(data), isExtractable, usages);
      if (format === "spki") {
        checkUsages(publicAllowed, usages);
        const info = parseSpki(bytesFrom(data));
        if (info?.oid !== oid) dataError();
        const bytes = parseSizedSpki(info, publicSize) ?? dataError();
        return importPublic(bytes, isExtractable, usages);
      }
      if (format === "pkcs8") {
        checkUsages(privateAllowed, usages);
        const info = parsePkcs8(bytesFrom(data));
        if (info?.oid !== oid) dataError();
        const seed = parseSeedPkcs8(info, seedSize) ?? dataError();
        return importSeed(seed, isExtractable, usages);
      }
      if (format !== "jwk") unsupportedImport();
      const jwk = jwkFrom(data);
      readJwk(jwk, isExtractable, usages, "AKP", name);
      const pub = getSized(jwk, "pub", publicSize);
      if (!hasMember(jwk, "priv"))
        return importPublic(pub, isExtractable, usages);
      const key = importSeed(
        getSized(jwk, "priv", seedSize),
        isExtractable,
        usages,
      );
      if (!isEqual(publicBytes(key.handle), pub)) dataError();
      return key;
    },
    export(format, key) {
      if (format === "raw-public" || format === "spki") {
        expectType(key, "public");
        const bytes = exportBytes(key);
        return format === "spki" ? okpSpki(oid, bytes) : bytes;
      }
      if (format === "raw-seed" || format === "pkcs8") {
        expectType(key, "private");
        const seed = exportBytes(key);
        return format === "pkcs8" ? seedPkcs8(oid, seed) : seed;
      }
      if (format !== "jwk") unsupportedExport();
      const members: Record<string, Uint8Array> = {};
      if (key.type === "private") {
        members.priv = exportBytes(key);
        members.pub = publicBytes(key.handle);
      } else members.pub = exportBytes(key);
      return writeJwk(name, key.isExtractable, key.usages, "AKP", members);
    },
  };
}

function mlKem(level: number, publicSize: number): Family {
  const name = `ML-KEM-${level}`;
  return lattice(
    {
      name,
      oid: level === 768 ? OID.mlKem768 : OID.mlKem1024,
      level,
      seedSize: 64,
      publicSize,
      prefix: "ml-kem",
      publicAllowed: ENCAPSULATE_KEY | ENCAPSULATE_BITS,
      privateAllowed: DECAPSULATE_KEY | DECAPSULATE_BITS,
    },
    {
      check(bytes) {
        try {
          call("ml-kem-encapsulate", [level, bytes]);
          return true;
        } catch {
          return false;
        }
      },
      encapsulate(key, mode) {
        const [ciphertext, shared] = call(
          "ml-kem-encapsulate",
          [level, key.handle],
          [0, mode],
        );
        if (shared == null || !isArrayBuffer(ciphertext)) unexpected();
        return [ciphertext, shared];
      },
      decapsulate(key, ciphertext, mode) {
        if (ciphertext.length !== (level === 768 ? 1088 : 1568)) dataError();
        return derived(
          "ml-kem-decapsulate",
          [level, key.handle, ciphertext],
          mode,
          32,
        ).value;
      },
    },
  );
}

function contextOf(params: Params): Uint8Array {
  const context = params.context ?? new Uint8Array(0);
  if (context.length > 255) operationError();
  return context;
}

function mlDsa(level: number, publicSize: number): Family {
  const name = `ML-DSA-${level}`;
  return lattice(
    {
      name,
      oid: { 44: OID.mlDsa44, 65: OID.mlDsa65 }[level] ?? OID.mlDsa87,
      level,
      seedSize: 32,
      publicSize,
      prefix: "ml-dsa",
      publicAllowed: VERIFY,
      privateAllowed: SIGN,
    },
    {
      sign(params, key, data) {
        expectType(key, "private");
        return bytesOf(
          "ml-dsa-sign",
          level,
          key.handle,
          data,
          contextOf(params),
        );
      },
      verify(params, key, signature, data) {
        expectType(key, "public");
        const context = contextOf(params);
        return isTrue(
          "ml-dsa-verify",
          level,
          key.handle,
          data,
          context,
          signature,
        );
      },
    },
  );
}

function chachaCrypt(op: string) {
  return (params: Params, key: KeyData, data: Uint8Array): Uint8Array => {
    const iv = params.iv ?? unexpected();
    if (iv.length !== 12)
      operationError('The "iv" has an unexpected length -- must be 16 bytes');
    if ((params.tagLength ?? 128) !== 128)
      operationError("The tag length is invalid: Must be 128 bits");
    if (op.endsWith("decrypt") && data.length < 16)
      operationError("The provided data is too small");
    const ad = params.additionalData ?? new Uint8Array(0);
    return bytesOf(op, key.handle, iv, ad, data);
  };
}

const CHACHA = "ChaCha20-Poly1305";

const importChacha: Family["importSecret"] = (
  _params,
  size,
  make,
  isExtractable,
  usages,
) => {
  checkUsages(CIPHER, usages);
  if (size !== 32) dataError(`${CHACHA} key data must be 256 bits`);
  return secret({ name: CHACHA }, isExtractable, usages, make(256));
};

const chacha20Poly1305: Family = {
  encrypt: chachaCrypt("chacha20-poly1305-encrypt"),
  decrypt: chachaCrypt("chacha20-poly1305-decrypt"),
  generate(_params, isExtractable, usages) {
    checkUsages(CIPHER, usages);
    const handle = handleOf("random", [32], modeOf(isExtractable));
    return secret({ name: CHACHA }, isExtractable, usages, handle);
  },
  importSecret: importChacha,
  import(format, data, params, isExtractable, usages) {
    const isJwk = format === "jwk";
    if (format !== "raw-secret" && !isJwk) unsupportedImport();
    let bytes: Uint8Array;
    if (isJwk) {
      checkUsages(CIPHER, usages);
      const jwk = jwkFrom(data);
      readJwk(jwk, isExtractable, usages, "oct", "C20P");
      bytes = getBytes(jwk, "k");
    } else bytes = bytesFrom(data);
    return importChacha(
      params,
      bytes.length,
      () => importBytes(bytes, isExtractable),
      isExtractable,
      usages,
    );
  },
  export(format, key) {
    if (format === "raw-secret") return exportBytes(key);
    if (format !== "jwk") unsupportedExport();
    return writeJwk("C20P", key.isExtractable, key.usages, "oct", {
      k: exportBytes(key),
    });
  },
  keyLength: () => 256,
};

export const FAMILIES: Record<string, Family> = {
  "AES-CBC": aes("CBC", CIPHER, {
    encrypt: cbc("aes-cbc-encrypt"),
    decrypt: cbc("aes-cbc-decrypt"),
  }),
  "AES-CTR": aes("CTR", CIPHER, { encrypt: ctr, decrypt: ctr }),
  "AES-GCM": aes("GCM", CIPHER, { encrypt: gcmEncrypt, decrypt: gcmDecrypt }),
  "AES-KW": aes("KW", WRAP_KEY | UNWRAP_KEY, {
    encrypt: kwWrap,
    decrypt: kwUnwrap,
  }),
  HMAC: hmac,
  PBKDF2: pbkdf2,
  HKDF: hkdf,
  "RSASSA-PKCS1-v1_5": rsassa,
  "RSA-PSS": rsaPss,
  "RSA-OAEP": rsaOaep,
  ECDSA: ecdsa,
  ECDH: ecdh,
  Ed25519: ed25519,
  X25519: x25519,
  "ML-KEM-768": mlKem(768, 1184),
  "ML-KEM-1024": mlKem(1024, 1568),
  "ML-DSA-44": mlDsa(44, 1312),
  "ML-DSA-65": mlDsa(65, 1952),
  "ML-DSA-87": mlDsa(87, 2592),
  [CHACHA]: chacha20Poly1305,
};
