import { generateKeyPairSync } from "node:crypto";
import process from "node:process";
import { publicKeyOf } from "#updates";

export function updateKey(): string {
  const key = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  }).privateKey.export({ type: "pkcs8", format: "pem" });
  process.env.NATIVIUM_UPDATE_PUBLIC_KEY = publicKeyOf(key);
  return key;
}
