import type { Host } from "./host.ts";

export const connection: { host: Host | null; settle: () => void } = {
  host: null,
  settle: () => {},
};

export function nativeHost(): Host | null {
  return (
    connection.host ??
    (globalThis as typeof globalThis & { __nativium?: Host }).__nativium ??
    null
  );
}
