import { DOMException } from "#web/events";
import { idl } from "#web/idl";
import { normalizeKeyGen } from "#web/parts/subtle/subtle";

const TOKEN = Symbol("certificate");
const PREFIX =
  "Failed to execute 'generateCertificate' on 'RTCPeerConnection': ";
const YEAR = 365 * 24 * 60 * 60 * 1000;

export type Fingerprint = { algorithm: string; value: string };

type Handle = { id: number; expires: number; fingerprint: Fingerprint };

const handles = new WeakMap<object, Handle>();

function handleOf(self: object): Handle {
  const found = handles.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCCertificate {
  constructor(token?: symbol, handle?: Handle) {
    if (token !== TOKEN || handle == null)
      throw new TypeError(
        "Failed to construct 'RTCCertificate': Illegal constructor",
      );
    handles.set(this, handle);
  }

  get expires(): number {
    return handleOf(this).expires;
  }

  getFingerprints(): Array<Fingerprint> {
    const { fingerprint } = handleOf(this);
    return [{ algorithm: fingerprint.algorithm, value: fingerprint.value }];
  }
}
idl(RTCCertificate);

export function wrapCertificate(handle: Handle): RTCCertificate {
  return new RTCCertificate(TOKEN, handle);
}

export function certificateHandle(value: unknown): Handle | undefined {
  return typeof value === "object" && value != null
    ? handles.get(value)
    : undefined;
}

export type KeyRequest = { isRsa: boolean; modulus: number; expires: number };

function unsupported(message: string): never {
  throw new DOMException(`${PREFIX}${message}`, "NotSupportedError");
}

export function keyRequest(algorithm: unknown): KeyRequest {
  const params = normalizeKeyGen(algorithm, PREFIX);
  let expires = -1;
  if (typeof algorithm === "object" && algorithm != null) {
    const value: unknown = Reflect.get(algorithm, "expires");
    if (value !== undefined) {
      if (typeof value !== "number")
        throw new TypeError(`${PREFIX}Invalid type for expires attribute.`);
      if (Number.isNaN(value) || value < 0)
        throw new TypeError(
          `${PREFIX}The value for 'expires' is outside the valid range.`,
        );
      expires = Math.min(Math.trunc(value), YEAR);
    }
  }
  if (params.name === "ECDSA") {
    if (params.namedCurve !== "P-256")
      unsupported(
        "The 1st argument provided is an AlgorithmIdentifier with a supported algorithm name, but the parameters are not supported.",
      );
    return { isRsa: false, modulus: 0, expires };
  }
  if (params.name !== "RSASSA-PKCS1-v1_5")
    unsupported(
      "The 1st argument provided is an AlgorithmIdentifier, but the algorithm is not supported.",
    );
  const exponent = [...(params.publicExponent ?? [])];
  while (exponent[0] === 0) exponent.shift();
  const modulus = params.modulusLength ?? 0;
  if (
    params.hash !== "SHA-256" ||
    exponent.join(",") !== "1,0,1" ||
    modulus < 1024 ||
    modulus > 8192
  )
    unsupported(
      "The 1st argument provided is an AlgorithmIdentifier with a supported algorithm name, but the parameters are not supported.",
    );
  return { isRsa: true, modulus, expires };
}
