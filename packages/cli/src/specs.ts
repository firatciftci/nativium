import {
  generateKotlin,
  generateSwift,
  parseSpec,
  pascal,
} from "@nativium/core/internal/specs";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";

const SWIFT = path.join("hosts", "ios", "Sources");
const KOTLIN = path.join(
  "hosts",
  "android",
  "src",
  "main",
  "kotlin",
  "dev",
  "nativium",
  "specs",
);
const UNITS: Record<string, string> = {
  "sn.appleSignIn": "NativiumAppleSignIn",
  "sn.appReview": "NativiumReview",
  "sn.capture": "NativiumCapture",
  "sn.contacts": "NativiumContacts",
  "sn.credentials": "NativiumCredentials",
  "sn.digitalGoods": "NativiumPurchases",
  "sn.geolocation": "NativiumGeolocation",
  "sn.recognition": "NativiumSpeech",
};

export function hostSpecs(checkout: string): Map<string, string> {
  const files = ["native", "web"]
    .flatMap((folder) => {
      const directory = path.join(checkout, "packages", "core", "src", folder);
      return readdirSync(directory)
        .filter((name) => name.endsWith(".native.ts"))
        .map((name) => path.join(directory, name));
    })
    .toSorted((a, b) => a.localeCompare(b));
  const specs = new Map<string, string>();
  for (const file of files) {
    const name = path.basename(file);
    const spec = parseSpec(file, readFileSync(file, "utf8"));
    if (spec == null) continue;
    const type = `${pascal(spec.name)}Spec`;
    const unit = UNITS[spec.name];
    const swift = generateSwift(spec, name);
    specs.set(
      path.join(SWIFT, unit ?? "Nativium", "Specs", `${type}.swift`),
      unit == null ? swift.replace("import Nativium\n", "") : swift,
    );
    specs.set(
      path.join(KOTLIN, `${type}.kt`),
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
  return specs;
}

export function writeHostSpecs(checkout: string): void {
  const specs = hostSpecs(checkout);
  const sources = path.join(checkout, SWIFT);
  const folders = [
    ...readdirSync(sources).map((unit) => path.join(sources, unit, "Specs")),
    path.join(checkout, KOTLIN),
  ].filter((folder) => existsSync(folder));
  for (const folder of folders)
    for (const name of readdirSync(folder))
      if (
        !name.startsWith(".") &&
        !specs.has(path.relative(checkout, path.join(folder, name)))
      )
        rmSync(path.join(folder, name), { recursive: true, force: true });
  for (const [file, text] of specs) {
    const target = path.join(checkout, file);
    if (existsSync(target) && readFileSync(target, "utf8") === text) continue;
    mkdirSync(path.dirname(target), { recursive: true });
    const temporary = path.join(
      path.dirname(target),
      `.${path.basename(target)}.${process.pid}`,
    );
    writeFileSync(temporary, text);
    renameSync(temporary, target);
  }
}
