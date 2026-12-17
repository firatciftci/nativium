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

Object.defineProperty(globalThis, Symbol.for("nativium.platform"), {
  configurable: true,
  get: (): "android" | "ios" | undefined => {
    const host = nativeHost();
    if (host == null) return undefined;
    return host.profile ?? (host.platform === "ios" ? "ios" : "android");
  },
});
