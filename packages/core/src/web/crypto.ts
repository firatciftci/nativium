import type { SubtleBackend } from "#host";
import type { SubtleCrypto } from "./parts/subtle.ts";
import { DOMException } from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { part } from "./parts.ts";
import { QuotaExceededError } from "./storage.ts";
import { backends } from "./subtle-backend.ts";

const MAX_BYTES = 65_536;
const PREFIX = "Failed to execute 'getRandomValues' on 'Crypto': ";
const NOT_INTEGER: Record<string, string> = {
  "[object Float16Array]": "Float16",
  "[object Float32Array]": "Float32",
  "[object Float64Array]": "Float64",
  "[object DataView]": "DataView",
};

const byteLength: unknown = Reflect.get(
  Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength") ?? {},
  "get",
);

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof byteLength !== "function"
  )
    return false;
  try {
    Reflect.apply(byteLength, value, []);
    return true;
  } catch {
    return false;
  }
}

export function subtlePart(): ReturnType<typeof part<"subtle">> {
  const loaded = part("subtle");
  if (backends.current != null) loaded.setBackend(backends.current);
  return loaded;
}

const cryptos = slotted<{
  randomBytes: (length: number) => ArrayBuffer;
  subtle: SubtleCrypto | null;
}>();

export class Crypto {
  constructor() {
    throw new TypeError("Illegal constructor");
  }

  getRandomValues<T extends ArrayBufferView>(...args: Array<T>): T {
    const { randomBytes } = cryptos.slot(this);
    if (args.length === 0)
      throw new TypeError(`${PREFIX}1 argument required, but only 0 present.`);
    const [array] = args;
    if (!ArrayBuffer.isView(array))
      throw new TypeError(
        `${PREFIX}parameter 1 is not of type 'ArrayBufferView'.`,
      );
    if (!isArrayBuffer(array.buffer))
      throw new TypeError(
        `${PREFIX}The provided ArrayBufferView value must not be shared.`,
      );
    const type = NOT_INTEGER[Object.prototype.toString.call(array)];
    if (type != null)
      throw new DOMException(
        `${PREFIX}The provided ArrayBufferView is of type '${type}', which is not an integer array type.`,
        "TypeMismatchError",
      );
    if (array.byteLength > MAX_BYTES)
      throw new QuotaExceededError(
        `${PREFIX}The ArrayBufferView's byte length (${array.byteLength}) exceeds the number of bytes of entropy available via this API (${MAX_BYTES}).`,
      );
    const bytes = new Uint8Array(randomBytes(array.byteLength));
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(bytes);
    return array;
  }

  get subtle(): SubtleCrypto {
    const slot = cryptos.slot(this);
    slot.subtle ??= subtlePart().createSubtle();
    return slot.subtle;
  }

  randomUUID(): string {
    const bytes = new Uint8Array(cryptos.slot(this).randomBytes(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    let hex = "";
    for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

idl(Crypto);
const getRandomValues: unknown = Reflect.get(
  Crypto.prototype,
  "getRandomValues",
);
if (typeof getRandomValues === "function")
  Object.defineProperty(getRandomValues, "length", { value: 1 });

export function createCrypto(
  randomBytes: (length: number) => ArrayBuffer,
  subtle?: SubtleBackend,
): Crypto {
  if (subtle != null) backends.current = subtle;
  const crypto = Object.create(Crypto.prototype) as Crypto;
  cryptos.slots.set(crypto, { randomBytes, subtle: null });
  return crypto;
}
