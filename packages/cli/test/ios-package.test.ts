import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isPrebuilt, minimumXcode, xcodeError } from "#ios";

const MANIFEST = fileURLToPath(
  new URL("../../../hosts/ios/Package.swift", import.meta.url),
);
const folders: Array<string> = [];

afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function stage(entries: Array<string>): string {
  const folder = mkdtempSync(path.join(tmpdir(), "sn-ios-package-"));
  folders.push(folder);
  copyFileSync(MANIFEST, path.join(folder, "Package.swift"));
  for (const entry of entries) {
    if (entry.includes("/")) {
      mkdirSync(path.join(folder, path.dirname(entry)), { recursive: true });
      writeFileSync(path.join(folder, entry), "27.4\n");
    } else mkdirSync(path.join(folder, entry), { recursive: true });
  }
  return folder;
}

type Manifest = {
  products: Array<{ name: string; targets: Array<string> }>;
  targets: Array<{ name: string; type: string; path: string | null }>;
  dependencies: Array<unknown>;
};

function manifest(folder: string): Manifest {
  return JSON.parse(
    execFileSync(
      "xcrun",
      ["swift", "package", "--disable-sandbox", "dump-package"],
      { cwd: folder, encoding: "utf8" },
    ),
  ) as Manifest;
}

function targetsOf(described: Manifest, product: string): Array<string> {
  return (
    described.products.find((item) => item.name === product)?.targets ?? []
  );
}

describe.runIf(process.platform === "darwin")("the iOS host package", () => {
  it("compiles the host from source in the checkout", () => {
    const described = manifest(stage(["Sources"]));
    expect(targetsOf(described, "Nativium")).toEqual(["Nativium"]);
    expect(
      described.targets.find((target) => target.name === "Nativium")?.type,
    ).toBe("regular");
    expect(described.dependencies).toHaveLength(1);
  });

  it("links the prebuilt host and Nuke when the package ships no sources", () => {
    const described = manifest(stage([]));
    expect(
      targetsOf(described, "Nativium").toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(
      [
        "Nativium",
        "NativiumCore",
        "NativiumCrypto",
        "NativiumEngine",
        "NativiumServiceExtension",
        "Nuke",
        "hermesvm",
      ].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(targetsOf(described, "NativiumGeolocation")).toEqual([
      "NativiumGeolocation",
    ]);
    expect(described.dependencies).toEqual([]);
    const host = described.targets.filter((target) =>
      target.path?.startsWith("Frameworks/Host/"),
    );
    expect(
      host.map((target) => target.name).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(
      [
        "Nativium",
        "NativiumAppleSignIn",
        "NativiumCapture",
        "NativiumContacts",
        "NativiumCredentials",
        "NativiumCrypto",
        "NativiumEngine",
        "NativiumGeolocation",
        "NativiumPurchases",
        "NativiumReview",
        "NativiumServiceExtension",
        "NativiumShareExtension",
        "NativiumSpeech",
        "Nuke",
      ].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(
      host.every(
        (target) =>
          target.type === "binary" &&
          target.path === `Frameworks/Host/Release/${target.name}.xcframework`,
      ),
    ).toBe(true);
  });

  it("links the debug build of the host for the dev app", () => {
    const folder = stage([]);
    writeFileSync(path.join(folder, "CDP"), "");
    const described = manifest(folder);
    expect(
      described.targets.find((target) => target.name === "Nativium")?.path,
    ).toBe("Frameworks/Host/Debug/Nativium.xcframework");
    expect(
      described.targets.find((target) => target.name === "hermesvm")?.path,
    ).toBe("Frameworks/hermes-cdp/hermesvm.xcframework");
  });
});

describe("the Xcode an iOS build needs", () => {
  it("is the one that built the prebuilt host", () => {
    const prebuilt = stage(["Frameworks/Host/xcode"]);
    expect(isPrebuilt(prebuilt)).toBe(true);
    expect(minimumXcode(prebuilt)).toBe("27.4");
    expect(xcodeError("Xcode 27.4\nBuild version 27D1\n", "27.4")).toBeNull();
    expect(xcodeError("Xcode 28.0\n", "27.4")).toBeNull();
    expect(xcodeError("Xcode 27.3\n", "27.4")).toBe(
      "building for iOS needs Xcode 27.4 or later, which built Nativium's iOS frameworks; this Mac has Xcode 27.3",
    );
  });

  it("is 27.2 for the checkout, which reads Xcode's JSON project format", () => {
    const checkout = stage(["Sources", "Frameworks/Host/xcode"]);
    expect(isPrebuilt(checkout)).toBe(false);
    expect(minimumXcode(checkout)).toBe("27.2");
    expect(xcodeError("Xcode 27.2\n", "27.2")).toBeNull();
    expect(xcodeError("Xcode 26.4\n", "27.2")).toContain(
      "which reads Xcode's JSON project format",
    );
  });
});
