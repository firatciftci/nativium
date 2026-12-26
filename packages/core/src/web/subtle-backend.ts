import type { SubtleBackend } from "#host";

export const backends: { current: SubtleBackend | null } = { current: null };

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

export function digest(
  name: string,
  source: string | ArrayBuffer,
): Uint8Array<ArrayBuffer> | null {
  const data =
    typeof source === "string"
      ? new TextEncoder().encode(source).buffer
      : source;
  const [result] = backends.current?.("digest", [name, data]) ?? [];
  return isArrayBuffer(result) ? new Uint8Array(result) : null;
}
