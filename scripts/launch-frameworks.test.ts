import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const sources = fileURLToPath(new URL("../hosts/ios/Sources", import.meta.url));
const ALWAYS_LINKED = [
  "Nativium",
  "NativiumCrypto",
  "NativiumEngine",
  "NativiumServiceExtension",
];
const SLOW_TO_LOAD = [
  "AuthenticationServices",
  "Contacts",
  "ContactsUI",
  "PhotosUI",
  "StoreKit",
];

it("keeps frameworks that are slow to load out of every app's launch", () => {
  const found: Array<string> = [];
  for (const target of ALWAYS_LINKED) {
    const folder = path.join(sources, target);
    const files = readdirSync(folder, { recursive: true, withFileTypes: true });
    for (const entry of files) {
      if (!entry.isFile() || !/\.(?:swift|mm?|h)$/.test(entry.name)) continue;
      const text = readFileSync(
        path.join(entry.parentPath, entry.name),
        "utf8",
      );
      for (const framework of SLOW_TO_LOAD) {
        const imported = new RegExp(
          String.raw`^\s*(?:@preconcurrency\s+)?(?:import\s+${framework}\b|#import\s+<${framework}/|@import\s+${framework}\b)`,
          "m",
        );
        if (imported.test(text))
          found.push(`${target}/${entry.name} imports ${framework}`);
      }
    }
  }
  expect(found).toEqual([]);
});
