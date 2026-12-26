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
  text: string,
): Uint8Array<ArrayBuffer> | null {
  const { buffer } = new TextEncoder().encode(text);
  const [result] = backends.current?.("digest", [name, buffer]) ?? [];
  return isArrayBuffer(result) ? new Uint8Array(result) : null;
}
