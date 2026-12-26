import { generateKeyPairSync } from "node:crypto";
import process from "node:process";
import { publicKeyOf } from "#updates";

export function newKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  });
}

export function updateKeys(): [string, string] {
  const keys: [string, string] = [newKey(), newKey()];
  process.env.NATIVIUM_UPDATE_PUBLIC_KEYS = keys
    .map((key) => publicKeyOf(key))
    .join(",");
  return keys;
}
