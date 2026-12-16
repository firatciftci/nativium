import { nativeHost } from "#connection";
import { Blob, blobBytes } from "./form-data.ts";
import {
  forgetSourceURL,
  isLinkedSource,
  sourceURL,
} from "./media-source-link.ts";

const local = new Map<string, Blob>();

function keyOf(url: string): string {
  return url.split("#", 1)[0] ?? url;
}

function originOf(): string {
  const location = Reflect.get(globalThis, "location") as
    | { origin?: string }
    | undefined;
  return location?.origin ?? "null";
}

function uuid(): string {
  const crypto = Reflect.get(globalThis, "crypto") as
    | { randomUUID?: () => string }
    | undefined;
  if (crypto?.randomUUID != null) return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () =>
    Math.floor(Math.random() * 16).toString(16),
  ).join("");
  const variant = ((Number.parseInt(hex[16] ?? "0", 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function required(method: string, count: number): void {
  if (count === 0)
    throw new TypeError(
      `Failed to execute '${method}' on 'URL': 1 argument required, but only 0 present.`,
    );
}

function createObjectURL(...args: Array<unknown>): string {
  required("createObjectURL", args.length);
  const [blob] = args;
  if (isLinkedSource(blob)) {
    const url = `blob:${originOf()}/${uuid()}`;
    sourceURL(blob as object, url);
    return url;
  }
  if (!(blob instanceof Blob))
    throw new TypeError(
      "Failed to execute 'createObjectURL' on 'URL': Overload resolution failed.",
    );
  const url = `blob:${originOf()}/${uuid()}`;
  const native = nativeHost();
  const bytes = blobBytes(blob);
  if (
    native?.blobRegister?.(url, blob.type, new Uint8Array(bytes).buffer) !==
    true
  )
    local.set(url, blob);
  return url;
}

function revokeObjectURL(...args: Array<unknown>): void {
  required("revokeObjectURL", args.length);
  const url = keyOf(String(args[0]));
  local.delete(url);
  forgetSourceURL(url);
  nativeHost()?.blobRevoke?.(url);
}

export function resolveBlobURL(url: string): Blob | null {
  const key = keyOf(url);
  const known = local.get(key);
  if (known != null) return known;
  const found = nativeHost()?.blobRead?.(key);
  return found == null ? null : new Blob([found[1]], { type: found[0] });
}

export function installObjectURLs(target: object): void {
  for (const [name, method] of [
    ["createObjectURL", createObjectURL],
    ["revokeObjectURL", revokeObjectURL],
  ] as const) {
    Object.defineProperties(method, {
      length: { value: 1 },
      name: { value: name },
    });
    Object.defineProperty(target, name, {
      value: method,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}
