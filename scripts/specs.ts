import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  generateKotlin,
  generateSwift,
  parseSpec,
  pascal,
} from "#core/native/codegen";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = process.argv[2] ?? root;
const folders = ["native", "web"].map((folder) =>
  path.join(root, "packages/core/src", folder),
);
const sources = path.join(out, "hosts/ios/Sources");
const swift = path.join(sources, "Nativium/Specs");
const units: Record<string, string> = {
  "sn.appleSignIn": "NativiumAppleSignIn",
  "sn.appReview": "NativiumReview",
  "sn.capture": "NativiumCapture",
  "sn.contacts": "NativiumContacts",
  "sn.credentials": "NativiumCredentials",
  "sn.digitalGoods": "NativiumPurchases",
  "sn.geolocation": "NativiumGeolocation",
  "sn.recognition": "NativiumSpeech",
};
const kotlin = path.join(
  out,
  "hosts/android/src/main/kotlin/dev/nativium/specs",
);

mkdirSync(swift, { recursive: true });
mkdirSync(kotlin, { recursive: true });
const files = folders
  .flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".native.ts"))
      .map((name) => path.join(folder, name)),
  )
  .toSorted((a, b) => a.localeCompare(b));
for (const file of files) {
  const name = path.basename(file);
  const spec = parseSpec(file, readFileSync(file, "utf8"));
  if (spec == null) continue;
  const type = `${pascal(spec.name)}Spec`;
  const unit = units[spec.name];
  const generated = generateSwift(spec, name);
  if (unit == null)
    writeFileSync(
      path.join(swift, `${type}.swift`),
      generated.replace("import Nativium\n", ""),
    );
  else {
    const folder = path.join(sources, unit, "Specs");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `${type}.swift`), generated);
  }
  writeFileSync(
    path.join(kotlin, `${type}.kt`),
    generateKotlin(spec, name)
      .replaceAll(
        /^(?=(?:abstract |enum |data |sealed |value )?(?:class|interface|object) )/gm,
        "internal ",
      )
      .replace("package dev.nativium.specs\n", (line) =>
        spec.view == null
          ? line
          : `${line}\nimport dev.nativium.${type.replace(/Spec$/, "View")}`,
      ),
  );
}
