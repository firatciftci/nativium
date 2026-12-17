import { hasFamily, useFamily } from "#native/linked";
import { profile } from "#profile";
import Native from "./credentials.native.ts";
import { DOMException } from "./events.ts";
import { idl, slotted } from "./idl.ts";

const INTERNAL = Symbol("credentials");
const NOT_ALLOWED =
  "The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.";
const BAD_RP =
  "The relying party ID is not a registrable domain suffix of, nor equal to the current domain. Subsequently, an attempt to fetch the .well-known/webauthn resource of the claimed RP ID failed.";
const EXCLUDED =
  "The user attempted to register an authenticator that contains one of the credentials already registered with the relying party.";
const ONE_TYPE =
  "Only exactly one of 'password', 'federated', and 'publicKey' credential types are currently supported.";
const NO_TYPE = "No credential type was specified in the request.";
const OTP_TIMEOUT = 240_000;
const OTP_PATH = [
  "CredentialRequestOptions",
  "otp",
  "OTPCredentialRequestOptions",
  "transport",
];
const DEFAULT_TIMEOUT = 300_000;
const MIN_TIMEOUT = 10_000;
const MAX_TIMEOUT = 600_000;
const DEFAULT_PARAMETERS = [
  { type: "public-key", alg: -7 },
  { type: "public-key", alg: -257 },
];

type Dictionary = Record<string, unknown>;

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function toBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[\w-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (const [index, char] of [...binary].entries())
    bytes[index] = char.codePointAt(0) ?? 0;
  return bytes;
}

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}

class Reader {
  private readonly prefix: string;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  dictionary(value: unknown, path: Array<string>): Dictionary | null {
    if (value == null) return null;
    if (typeof value !== "object" && typeof value !== "function")
      throw new TypeError(
        `${this.at(path)}The provided value is not of type '${path.at(-1) ?? ""}'.`,
      );
    return value as Dictionary;
  }

  at(path: Array<string>): string {
    let text = this.prefix;
    for (let index = 0; index + 1 < path.length; index += 2)
      text += `Failed to read the '${path[index + 1] ?? ""}' property from '${path[index] ?? ""}': `;
    return text;
  }

  required(
    dictionary: Dictionary,
    owner: string,
    name: string,
    path: Array<string>,
  ): unknown {
    const value = dictionary[name];
    if (value === undefined)
      throw new TypeError(
        `${this.at([...path, owner, name])}Required member is undefined.`,
      );
    return value;
  }

  bytes(value: unknown, path: Array<string>): Uint8Array<ArrayBuffer> {
    if (value instanceof ArrayBuffer)
      return Uint8Array.from(new Uint8Array(value));
    if (ArrayBuffer.isView(value))
      return Uint8Array.from(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
      );
    throw new TypeError(
      `${this.at(path)}The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.`,
    );
  }

  list(value: unknown, path: Array<string>): Array<unknown> {
    const iterator =
      value != null && typeof value === "object"
        ? (Reflect.get(value, Symbol.iterator) as unknown)
        : undefined;
    if (typeof iterator !== "function")
      throw new TypeError(
        `${this.at(path)}The provided value cannot be converted to a sequence.`,
      );
    return [...(value as Iterable<unknown>)];
  }
}

type Descriptor = { type: string; id: string; transports?: Array<string> };

function descriptors(
  reader: Reader,
  value: unknown,
  owner: string,
  name: string,
  path: Array<string>,
): Array<Descriptor> {
  if (value === undefined) return [];
  const out: Array<Descriptor> = [];
  const items = reader.list(value, [...path, owner, name]);
  for (const item of items) {
    const entry = reader.dictionary(item, [...path, owner, name])!;
    const inner = [...path, owner, name];
    const id = reader.bytes(
      reader.required(entry, "PublicKeyCredentialDescriptor", "id", inner),
      [...inner, "PublicKeyCredentialDescriptor", "id"],
    );
    const type = String(
      reader.required(entry, "PublicKeyCredentialDescriptor", "type", inner),
    );
    if (type !== "public-key") continue;
    out.push({
      type,
      id: toBase64url(id),
      ...(entry.transports !== undefined && {
        transports: reader.list(entry.transports, inner).map(String),
      }),
    });
  }
  return out;
}

function extensionsOf(value: unknown): Dictionary {
  if (value == null || typeof value !== "object") return {};
  const out: Dictionary = {};
  const source = value as Dictionary;
  if (source.credProps !== undefined) out.credProps = Boolean(source.credProps);
  return out;
}

function isRegistrable(host: string, id: string): boolean {
  if (id === "" || /^[\d.]+$/.test(id) || id.includes(":")) return false;
  return host === id || (id.includes(".") && host.endsWith(`.${id}`));
}

function originOf(): { origin: string; host: string } {
  return { origin: location.origin, host: location.hostname };
}

function selectionOf(selection: Dictionary | null): Dictionary {
  const residentKey =
    selection?.residentKey === undefined
      ? selection?.requireResidentKey === true
        ? "required"
        : "discouraged"
      : String(selection.residentKey);
  return {
    ...(selection?.authenticatorAttachment !== undefined && {
      authenticatorAttachment: String(selection.authenticatorAttachment),
    }),
    residentKey,
    requireResidentKey: residentKey === "required",
    userVerification:
      selection?.userVerification === undefined
        ? "preferred"
        : String(selection.userVerification),
  };
}

function creationRequest(reader: Reader, value: unknown): Dictionary {
  const path = ["CredentialCreationOptions", "publicKey"];
  const options = reader.dictionary(value, path)!;
  const owner = "PublicKeyCredentialCreationOptions";
  const selection = reader.dictionary(options.authenticatorSelection, [
    ...path,
    owner,
    "authenticatorSelection",
  ]);
  const challenge = reader.bytes(
    reader.required(options, owner, "challenge", path),
    [...path, owner, "challenge"],
  );
  const excluded = descriptors(
    reader,
    options.excludeCredentials,
    owner,
    "excludeCredentials",
    path,
  );
  const parameterList = reader.list(
    reader.required(options, owner, "pubKeyCredParams", path),
    [...path, owner, "pubKeyCredParams"],
  );
  const parameters: Array<{ type: string; alg: number }> = [];
  for (const item of parameterList) {
    const entry = reader.dictionary(item, [
      ...path,
      owner,
      "pubKeyCredParams",
    ])!;
    const inner = [...path, owner, "pubKeyCredParams"];
    const alg = Number(
      reader.required(entry, "PublicKeyCredentialParameters", "alg", inner),
    );
    const type = String(
      reader.required(entry, "PublicKeyCredentialParameters", "type", inner),
    );
    if (type === "public-key") parameters.push({ type, alg: Math.trunc(alg) });
  }
  const rp = reader.dictionary(reader.required(options, owner, "rp", path), [
    ...path,
    owner,
    "rp",
  ])!;
  const rpPath = [...path, owner, "rp"];
  const rpName = String(
    reader.required(rp, "PublicKeyCredentialRpEntity", "name", rpPath),
  );
  const user = reader.dictionary(
    reader.required(options, owner, "user", path),
    [...path, owner, "user"],
  )!;
  const userPath = [...path, owner, "user"];
  const displayName = String(
    reader.required(
      user,
      "PublicKeyCredentialUserEntity",
      "displayName",
      userPath,
    ),
  );
  const username = String(
    reader.required(user, "PublicKeyCredentialUserEntity", "name", userPath),
  );
  const userId = reader.bytes(
    reader.required(user, "PublicKeyCredentialUserEntity", "id", userPath),
    [...userPath, "PublicKeyCredentialUserEntity", "id"],
  );
  if (userId.length > 64) throw new TypeError("User handle exceeds 64 bytes.");
  if (parameterList.length > 0 && parameters.length === 0)
    throw new DOMException(
      "Required parameters missing in `options.publicKey`.",
      "NotSupportedError",
    );
  const { origin, host } = originOf();
  const rpId = rp.id === undefined ? host : String(rp.id);
  if (!isRegistrable(host, rpId))
    throw new DOMException(BAD_RP, "SecurityError");

  return {
    origin,
    timeout: options.timeout === undefined ? null : Number(options.timeout),
    publicKey: {
      rp: { id: rpId, name: rpName },
      user: { id: toBase64url(userId), name: username, displayName },
      challenge: toBase64url(challenge),
      pubKeyCredParams:
        parameterList.length === 0 ? DEFAULT_PARAMETERS : parameters,
      excludeCredentials: excluded,
      authenticatorSelection: selectionOf(selection),
      attestation:
        options.attestation === undefined
          ? "none"
          : String(options.attestation),
      hints:
        options.hints === undefined
          ? []
          : reader.list(options.hints, [...path, owner, "hints"]).map(String),
      extensions: extensionsOf(options.extensions),
    },
  };
}

function requestRequest(
  reader: Reader,
  value: unknown,
  mediation: string,
): Dictionary {
  const path = ["CredentialRequestOptions", "publicKey"];
  const options = reader.dictionary(value, path)!;
  const owner = "PublicKeyCredentialRequestOptions";
  const allowed = descriptors(
    reader,
    options.allowCredentials,
    owner,
    "allowCredentials",
    path,
  );
  const challenge = reader.bytes(
    reader.required(options, owner, "challenge", path),
    [...path, owner, "challenge"],
  );
  const { origin, host } = originOf();
  const rpId = options.rpId === undefined ? host : String(options.rpId);
  if (!isRegistrable(host, rpId))
    throw new DOMException(BAD_RP, "SecurityError");
  return {
    origin,
    mediation,
    timeout: options.timeout === undefined ? null : Number(options.timeout),
    publicKey: {
      rpId,
      challenge: toBase64url(challenge),
      allowCredentials: allowed,
      userVerification:
        options.userVerification === undefined
          ? "preferred"
          : String(options.userVerification),
      hints:
        options.hints === undefined
          ? []
          : reader.list(options.hints, [...path, owner, "hints"]).map(String),
      extensions: extensionsOf(options.extensions),
    },
  };
}

type Cbor =
  | number
  | string
  | boolean
  | null
  | Uint8Array
  | Array<Cbor>
  | Map<Cbor, Cbor>;

function decodeCbor(bytes: Uint8Array, start = 0): [Cbor, number] {
  const first = bytes[start] ?? 0;
  const major = first >> 5;
  const info = first & 31;
  let offset = start + 1;
  let length = info;
  if (info >= 24 && info <= 27) {
    const size = 1 << (info - 24);
    length = 0;
    for (let index = 0; index < size; index++)
      length = length * 256 + (bytes[offset + index] ?? 0);
    offset += size;
  }
  switch (major) {
    case 0: {
      return [length, offset];
    }
    case 1: {
      return [-1 - length, offset];
    }
    case 2: {
      return [bytes.slice(offset, offset + length), offset + length];
    }
    case 3: {
      return [
        new TextDecoder().decode(bytes.subarray(offset, offset + length)),
        offset + length,
      ];
    }
    case 4: {
      const list: Array<Cbor> = [];
      for (let index = 0; index < length; index++) {
        const [item, next] = decodeCbor(bytes, offset);
        list.push(item);
        offset = next;
      }
      return [list, offset];
    }
    case 5: {
      const map = new Map<Cbor, Cbor>();
      for (let index = 0; index < length; index++) {
        const [key, next] = decodeCbor(bytes, offset);
        const [item, after] = decodeCbor(bytes, next);
        map.set(key, item);
        offset = after;
      }
      return [map, offset];
    }
    default: {
      return [info === 21 ? true : info === 20 ? false : null, offset];
    }
  }
}

const P256_PREFIX = Uint8Array.of(
  0x30,
  0x59,
  0x30,
  0x13,
  0x06,
  0x07,
  0x2a,
  0x86,
  0x48,
  0xce,
  0x3d,
  0x02,
  0x01,
  0x06,
  0x08,
  0x2a,
  0x86,
  0x48,
  0xce,
  0x3d,
  0x03,
  0x01,
  0x07,
  0x03,
  0x42,
  0x00,
  0x04,
);
const ED25519_PREFIX = Uint8Array.of(
  0x30,
  0x2a,
  0x30,
  0x05,
  0x06,
  0x03,
  0x2b,
  0x65,
  0x70,
  0x03,
  0x21,
  0x00,
);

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

function publicKeyOf(authenticatorData: Uint8Array): {
  algorithm: number;
  spki: Uint8Array | null;
} {
  const idLength =
    ((authenticatorData[53] ?? 0) << 8) | (authenticatorData[54] ?? 0);
  const [key] = decodeCbor(authenticatorData, 55 + idLength);
  if (!(key instanceof Map)) return { algorithm: 0, spki: null };
  const algorithm = Number(key.get(3));
  const x = key.get(-2);
  const y = key.get(-3);
  if (algorithm === -7 && x instanceof Uint8Array && y instanceof Uint8Array)
    return { algorithm, spki: joined(P256_PREFIX, x, y) };
  if (algorithm === -8 && x instanceof Uint8Array)
    return { algorithm, spki: joined(ED25519_PREFIX, x) };
  return { algorithm, spki: null };
}

type HostResponse = {
  id: string;
  authenticatorAttachment: string | null;
  clientExtensionResults?: Dictionary;
  response: {
    clientDataJSON: string;
    attestationObject?: string;
    transports?: Array<string>;
    authenticatorData?: string;
    signature?: string;
    userHandle?: string | null;
  };
};

const responses = slotted<{ clientData: ArrayBuffer }>();

export class AuthenticatorResponse {
  constructor(...args: Array<unknown>) {
    const [token, clientData] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    responses.slots.set(this, { clientData: clientData as ArrayBuffer });
  }

  get clientDataJSON(): ArrayBuffer {
    return responses.slot(this).clientData;
  }
}

idl(AuthenticatorResponse);

const attestations = slotted<{
  attestationObject: ArrayBuffer;
  authenticatorData: Uint8Array;
  transports: Array<string>;
  algorithm: number;
  spki: Uint8Array | null;
}>();

export class AuthenticatorAttestationResponse extends AuthenticatorResponse {
  constructor(...args: Array<unknown>) {
    const [token, clientData, attestationObject, transports] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    super(INTERNAL, clientData);
    const [decoded] = decodeCbor(
      new Uint8Array(attestationObject as ArrayBuffer),
    );
    const data =
      decoded instanceof Map && decoded.get("authData") instanceof Uint8Array
        ? (decoded.get("authData") as Uint8Array)
        : new Uint8Array(0);
    const { algorithm, spki } = publicKeyOf(data);
    attestations.slots.set(this, {
      attestationObject: attestationObject as ArrayBuffer,
      authenticatorData: data,
      transports: transports as Array<string>,
      algorithm,
      spki,
    });
  }

  get attestationObject(): ArrayBuffer {
    return attestations.slot(this).attestationObject;
  }

  getAuthenticatorData(): ArrayBuffer {
    return bufferOf(attestations.slot(this).authenticatorData);
  }

  getPublicKey(): ArrayBuffer | null {
    const { spki } = attestations.slot(this);
    return spki == null ? null : bufferOf(spki);
  }

  getPublicKeyAlgorithm(): number {
    return attestations.slot(this).algorithm;
  }

  getTransports(): Array<string> {
    return [...attestations.slot(this).transports];
  }
}

idl(AuthenticatorAttestationResponse);

const assertions = slotted<{
  authenticatorData: ArrayBuffer;
  signature: ArrayBuffer;
  userHandle: ArrayBuffer | null;
}>();

export class AuthenticatorAssertionResponse extends AuthenticatorResponse {
  constructor(...args: Array<unknown>) {
    const [token, clientData, authenticatorData, signature, userHandle] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    super(INTERNAL, clientData);
    assertions.slots.set(this, {
      authenticatorData: authenticatorData as ArrayBuffer,
      signature: signature as ArrayBuffer,
      userHandle: userHandle as ArrayBuffer | null,
    });
  }

  get authenticatorData(): ArrayBuffer {
    return assertions.slot(this).authenticatorData;
  }

  get signature(): ArrayBuffer {
    return assertions.slot(this).signature;
  }

  get userHandle(): ArrayBuffer | null {
    return assertions.slot(this).userHandle;
  }
}

idl(AuthenticatorAssertionResponse);

const credentials = slotted<{ id: string; type: string }>();

export class Credential {
  static async isConditionalMediationAvailable(): Promise<boolean> {
    return false;
  }

  constructor(...args: Array<unknown>) {
    const [token, id, type] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    credentials.slots.set(this, { id: String(id), type: String(type) });
  }

  get id(): string {
    return credentials.slot(this).id;
  }

  get type(): string {
    return credentials.slot(this).type;
  }
}

idl(Credential);

const publicKeys = slotted<{
  rawId: ArrayBuffer;
  response: AuthenticatorResponse;
  attachment: string | null;
  extensions: Dictionary;
}>();

function decoded(text: string): Uint8Array<ArrayBuffer> {
  return fromBase64url(text) ?? new Uint8Array(0);
}

function parseJSON(
  method: string,
  owner: string,
  value: unknown,
  required: Array<string>,
  binary: Array<string>,
): Dictionary {
  const prefix = `Failed to execute '${method}' on 'PublicKeyCredential': `;
  const reader = new Reader(prefix);
  const options = reader.dictionary(value, []) ?? {};
  const names = [...required].toSorted((a, b) => a.localeCompare(b));
  for (const name of names) reader.required(options, owner, name, []);
  const out: Dictionary = { ...options };
  for (const name of binary) {
    if (options[name] === undefined) continue;
    const bytes = fromBase64url(String(options[name]));
    if (bytes == null)
      throw new DOMException(
        `${prefix}'${name}' contains invalid base64url data`,
        "EncodingError",
      );
    out[name] = bytes.buffer;
  }
  return out;
}

function credentialList(value: unknown): Array<Dictionary> {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const entry = item as Dictionary;
    return { ...entry, id: decoded(String(entry.id)).buffer };
  });
}

export class PublicKeyCredential extends Credential {
  static async isUserVerifyingPlatformAuthenticatorAvailable(): Promise<boolean> {
    return Native.supported ? Native.isAvailable() : false;
  }
  static override async isConditionalMediationAvailable(): Promise<boolean> {
    return Native.supported ? Native.isAvailable() : false;
  }
  static async getClientCapabilities(): Promise<Record<string, boolean>> {
    const isAvailable = Native.supported ? await Native.isAvailable() : false;
    return {
      conditionalCreate: false,
      conditionalGet: isAvailable,
      "extension:credProps": true,
      hybridTransport: isAvailable,
      passkeyPlatformAuthenticator: isAvailable,
      relatedOrigins: false,
      signalAllAcceptedCredentials: false,
      signalCurrentUserDetails: false,
      signalUnknownCredential: false,
      userVerifyingPlatformAuthenticator: isAvailable,
    };
  }
  static parseCreationOptionsFromJSON(options: unknown): Dictionary {
    const out = parseJSON(
      "parseCreationOptionsFromJSON",
      "PublicKeyCredentialCreationOptionsJSON",
      options,
      ["challenge", "pubKeyCredParams", "rp", "user"],
      ["challenge"],
    );
    const user = out.user as Dictionary;
    return {
      ...out,
      attestation: out.attestation ?? "none",
      excludeCredentials: credentialList(out.excludeCredentials),
      hints: out.hints ?? [],
      user: { ...user, id: decoded(String(user.id)).buffer },
    };
  }
  static parseRequestOptionsFromJSON(options: unknown): Dictionary {
    const out = parseJSON(
      "parseRequestOptionsFromJSON",
      "PublicKeyCredentialRequestOptionsJSON",
      options,
      ["challenge"],
      ["challenge"],
    );
    return {
      ...out,
      allowCredentials: credentialList(out.allowCredentials),
      hints: out.hints ?? [],
      userVerification: out.userVerification ?? "preferred",
    };
  }

  static async signalAllAcceptedCredentials(): Promise<void> {}

  static async signalCurrentUserDetails(): Promise<void> {}

  static async signalUnknownCredential(): Promise<void> {}

  constructor(...args: Array<unknown>) {
    const [token, value] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    const json = value as HostResponse;
    super(INTERNAL, json.id, "public-key");
    const { response } = json;
    const clientData = decoded(response.clientDataJSON).buffer;
    publicKeys.slots.set(this, {
      rawId: decoded(json.id).buffer,
      attachment: json.authenticatorAttachment,
      extensions: json.clientExtensionResults ?? {},
      response:
        response.attestationObject === undefined
          ? new AuthenticatorAssertionResponse(
              INTERNAL,
              clientData,
              decoded(response.authenticatorData ?? "").buffer,
              decoded(response.signature ?? "").buffer,
              response.userHandle == null
                ? null
                : decoded(response.userHandle).buffer,
            )
          : new AuthenticatorAttestationResponse(
              INTERNAL,
              clientData,
              decoded(response.attestationObject).buffer,
              response.transports ?? [],
            ),
    });
  }

  get rawId(): ArrayBuffer {
    return publicKeys.slot(this).rawId;
  }

  get response(): AuthenticatorResponse {
    return publicKeys.slot(this).response;
  }

  get authenticatorAttachment(): string | null {
    return publicKeys.slot(this).attachment;
  }

  getClientExtensionResults(): Dictionary {
    return structuredClone(publicKeys.slot(this).extensions);
  }

  toJSON(): Dictionary {
    const { response, attachment, extensions, rawId } = publicKeys.slot(this);
    const base64 = (buffer: ArrayBuffer): string =>
      toBase64url(new Uint8Array(buffer));
    const body: Dictionary =
      response instanceof AuthenticatorAttestationResponse
        ? {
            attestationObject: base64(response.attestationObject),
            authenticatorData: base64(response.getAuthenticatorData()),
            clientDataJSON: base64(response.clientDataJSON),
            ...(response.getPublicKey() != null && {
              publicKey: base64(response.getPublicKey() ?? new ArrayBuffer(0)),
            }),
            publicKeyAlgorithm: response.getPublicKeyAlgorithm(),
            transports: response.getTransports(),
          }
        : {
            authenticatorData: base64(
              (response as AuthenticatorAssertionResponse).authenticatorData,
            ),
            clientDataJSON: base64(response.clientDataJSON),
            signature: base64(
              (response as AuthenticatorAssertionResponse).signature,
            ),
            ...((response as AuthenticatorAssertionResponse).userHandle !=
              null && {
              userHandle: base64(
                (response as AuthenticatorAssertionResponse).userHandle ??
                  new ArrayBuffer(0),
              ),
            }),
          };
    return {
      authenticatorAttachment: attachment,
      clientExtensionResults: structuredClone(extensions),
      id: this.id,
      rawId: base64(rawId),
      response: body,
      type: this.type,
    };
  }
}

idl(PublicKeyCredential);

function hostError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  if (error.name === "InvalidStateError")
    return new DOMException(EXCLUDED, "InvalidStateError");
  if (error.name === "SecurityError")
    return new DOMException(BAD_RP, "SecurityError");
  if (["AbortError", "NotSupportedError", "UnknownError"].includes(error.name))
    return new DOMException(error.message, error.name);
  return new DOMException(NOT_ALLOWED, "NotAllowedError");
}

function timeoutOf(request: Dictionary): number {
  const { timeout } = request;
  if (typeof timeout !== "number" || !Number.isFinite(timeout))
    return DEFAULT_TIMEOUT;
  return Math.min(Math.max(timeout, MIN_TIMEOUT), MAX_TIMEOUT);
}

async function run(
  signal: AbortSignal | null,
  timeout: number,
  start: () => Promise<string>,
): Promise<PublicKeyCredential> {
  if (signal?.aborted === true) throw signal.reason;
  const aborted: { reject: (reason: unknown) => void } = { reject: () => {} };
  const onAbort = (): void => {
    Native.cancel();
    aborted.reject(signal?.reason);
  };
  const stopped = new Promise<never>((_resolve, reject) => {
    aborted.reject = reject;
  });
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    Native.cancel();
    aborted.reject(new DOMException(NOT_ALLOWED, "NotAllowedError"));
  }, timeout);
  const answer = (async () => {
    try {
      return await start();
    } catch (error) {
      throw hostError(error);
    }
  })();
  try {
    const text = await Promise.race([answer, stopped]);
    return new PublicKeyCredential(INTERNAL, JSON.parse(text) as HostResponse);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

function signalOf(options: Dictionary | null): AbortSignal | null {
  const signal = options?.signal;
  return signal instanceof AbortSignal ? signal : null;
}

export class CredentialsContainer {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal(new.target.name);
  }

  async create(...args: Array<unknown>): Promise<Credential | null> {
    const reader = new Reader(
      "Failed to execute 'create' on 'CredentialsContainer': ",
    );
    const options = reader.dictionary(args[0], ["CredentialCreationOptions"]);
    const kinds = ["password", "federated", "publicKey"].filter(
      (name) => options?.[name] !== undefined,
    );
    const request =
      options?.publicKey === undefined
        ? null
        : creationRequest(reader, options.publicKey);
    if (request == null || kinds.length !== 1)
      throw new DOMException(ONE_TYPE, "NotSupportedError");
    useFamily("credentials");
    return run(signalOf(options), timeoutOf(request), async () =>
      Native.create(JSON.stringify(request)),
    );
  }

  async get(...args: Array<unknown>): Promise<Credential | null> {
    const reader = new Reader(
      "Failed to execute 'get' on 'CredentialsContainer': ",
    );
    const options = reader.dictionary(args[0], ["CredentialRequestOptions"]);
    const transports =
      profile() === "android" ? transportsOf(reader, options?.otp) : null;
    const signal = signalOf(options);
    if (signal?.aborted === true) throw signal.reason;
    if (transports == null && options?.publicKey === undefined)
      throw new DOMException(NO_TYPE, "NotSupportedError");
    useFamily("credentials");
    if (options?.publicKey === undefined) {
      if (!transports?.includes("sms"))
        throw new DOMException(
          "Unsupported transport type for OTP Credentials",
          "NotSupportedError",
        );
      return receiveOtp(signal);
    }
    const mediation =
      options.mediation === undefined ? "optional" : String(options.mediation);
    const request = requestRequest(reader, options.publicKey, mediation);
    return run(signal, timeoutOf(request), async () =>
      Native.get(JSON.stringify(request)),
    );
  }

  async store(credential: unknown): Promise<Credential> {
    void credential;
    throw new DOMException(
      "Error connecting to Credential Management service.",
      "NotSupportedError",
    );
  }

  async preventSilentAccess(): Promise<void> {
    throw new DOMException(
      "Error connecting to Credential Management service.",
      "NotSupportedError",
    );
  }
}

idl(CredentialsContainer);

const codes = slotted<{ code: string }>();

export class OTPCredential extends Credential {
  constructor(...args: Array<unknown>) {
    const [token, code] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    super(INTERNAL, "", "otp");
    codes.slots.set(this, { code: String(code) });
  }

  get code(): string {
    return codes.slot(this).code;
  }
}

idl(OTPCredential);

function transportsOf(reader: Reader, value: unknown): Array<string> | null {
  if (value === undefined) return null;
  const options = reader.dictionary(value, OTP_PATH.slice(0, 3));
  if (options?.transport === undefined) return [];
  return reader.list(options.transport, OTP_PATH).map((item) => {
    const name = String(item);
    if (name !== "sms")
      throw new TypeError(
        `${reader.at(OTP_PATH)}The provided value '${name}' is not a valid enum value of type OTPCredentialTransportType.`,
      );
    return name;
  });
}

const DOMAIN = /(?:^|\s)@([a-z0-9.-]+) #([^#\s]+)(?: @([a-z0-9.-]+))?/i;

function smsOrigin(domain: string): string | null {
  const host = domain.toLowerCase();
  const isLocal =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(?:\.\d+){3}$/.test(host);
  try {
    return new URL(`${isLocal ? "http" : "https"}://${domain}`).origin;
  } catch {
    return null;
  }
}

export function parseSms(
  sms: string,
): { origins: Array<string>; code: string } | null {
  const match = DOMAIN.exec(sms);
  if (match == null) return null;
  const [, top = "", code = "", embedded] = match;
  const topOrigin = smsOrigin(top);
  if (topOrigin == null) return null;
  if (embedded == null) return { origins: [topOrigin], code };
  const embeddedOrigin = smsOrigin(embedded);
  if (embeddedOrigin == null) return null;
  return { origins: [embeddedOrigin, topOrigin], code };
}

const otp: { current: OtpRequest | null } = { current: null };

class OtpRequest {
  private readonly signal: AbortSignal | null;
  private readonly resolve: (credential: OTPCredential) => void;
  private readonly reject: (reason: unknown) => void;
  private readonly timer: ReturnType<typeof setTimeout>;

  private readonly onAbort = (): void => {
    this.fail(this.signal?.reason);
  };

  constructor(
    signal: AbortSignal | null,
    resolve: (credential: OTPCredential) => void,
    reject: (reason: unknown) => void,
  ) {
    this.signal = signal;
    this.resolve = resolve;
    this.reject = reject;
    this.timer = setTimeout(() => {
      this.fail(
        new DOMException("OTP retrieval timed out.", "InvalidStateError"),
      );
    }, OTP_TIMEOUT);
    signal?.addEventListener("abort", this.onAbort, { once: true });
  }

  private finish(): void {
    clearTimeout(this.timer);
    this.signal?.removeEventListener("abort", this.onAbort);
    if (otp.current !== this) return;
    otp.current = null;
    Native.stopOtp();
  }

  fail(reason: unknown): void {
    this.finish();
    this.reject(reason);
  }

  succeed(code: string): void {
    this.finish();
    this.resolve(new OTPCredential(INTERNAL, code));
  }
}

function received(request: OtpRequest, status: string, message: string): void {
  if (otp.current !== request) return;
  if (status === "unavailable") {
    request.fail(
      new DOMException("OTP backend unavailable.", "InvalidStateError"),
    );
    return;
  }
  if (status !== "received") return;
  const parsed = parseSms(message);
  if (parsed?.origins.length !== 1 || parsed.origins[0] !== location.origin)
    return;
  request.succeed(parsed.code);
}

async function receiveOtp(signal: AbortSignal | null): Promise<OTPCredential> {
  otp.current?.fail(
    new DOMException("OTP retrieval was cancelled.", "AbortError"),
  );
  return new Promise<OTPCredential>((resolve, reject) => {
    const request = new OtpRequest(signal, resolve, reject);
    otp.current = request;
    void Native.receiveOtp()
      .catch(() => ({ status: "unavailable", message: "" }))
      .then(({ status, message }) => {
        received(request, status, message);
      });
  });
}

function isLinked(): boolean {
  return hasFamily("credentials") && Native.supported;
}

export function installCredentials(): Record<string, unknown> {
  if (!isLinked()) return {};
  const container = new CredentialsContainer(INTERNAL);
  return {
    get credentials() {
      return container;
    },
  };
}

export function credentialsInterfaces(): Record<string, unknown> {
  if (!isLinked()) return {};
  return {
    AuthenticatorAssertionResponse,
    AuthenticatorAttestationResponse,
    AuthenticatorResponse,
    Credential,
    CredentialsContainer,
    ...(profile() === "android" && { OTPCredential }),
    PublicKeyCredential,
  };
}
