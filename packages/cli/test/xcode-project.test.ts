import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { generateIosProject, iosProject } from "#ios";
import { link } from "#link";
import { bundleApp } from "nativium/internal/build";

const folders: Array<string> = [];

afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function temporary(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "sn-xcode-project-"));
  folders.push(folder);
  return folder;
}

function stubHost(folder: string): string {
  const directory = path.join(folder, "hosts", "ios");
  const products = [
    "Nativium",
    "NativiumGeolocation",
    "NativiumServiceExtension",
  ];
  for (const product of products) {
    const sources = path.join(directory, "Sources", product);
    mkdirSync(sources, { recursive: true });
    writeFileSync(path.join(sources, `${product}.swift`), "");
  }
  writeFileSync(
    path.join(directory, "Package.swift"),
    `// swift-tools-version: 6.2\nimport PackageDescription\n\nlet package = Package(\n  name: "Nativium",\n  platforms: [.iOS(.v26)],\n  products: [${products.map((product) => `.library(name: "${product}", targets: ["${product}"])`).join(", ")}],\n  targets: [${products.map((product) => `.target(name: "${product}")`).join(", ")}]\n)\n`,
  );
  return directory;
}

it("tells the app and its push extension which app they belong to", async () => {
  const folder = temporary();
  const app = await bundleApp(
    fileURLToPath(new URL("fixtures/capabilities/used", import.meta.url)),
    { outDir: path.join(folder, "out"), hasBytecode: false },
  );
  const { ios } = app.linked;
  const { plists } = iosProject(
    { ...app, linked: { ...app.linked, ios: { ...ios, pushService: true } } },
    { directory: stubHost(folder), checkout: null, version: "0" },
    path.join(folder, "project"),
  );
  const owners = Object.fromEntries(
    Object.entries(plists)
      .filter(([, { info }]) => info.nativiumAppGroup != null)
      .map(([name, { info }]) => [name, info.nativiumAppID]),
  );
  expect(owners).toEqual({ [app.product]: app.id, NativiumPush: app.id });
});

it.runIf(process.platform === "darwin")(
  "writes a project in Xcode's JSON format that Xcode reads, with a library for each package and its extensions",
  async () => {
    const folder = temporary();
    const app = await bundleApp(
      fileURLToPath(new URL("fixtures/capabilities/used", import.meta.url)),
      { outDir: path.join(folder, "out"), hasBytecode: false },
    );
    const intents = path.join(folder, "Intents");
    mkdirSync(intents);
    writeFileSync(path.join(intents, "Intents.swift"), "");
    const { packages } = link(
      fileURLToPath(new URL("fixtures/capabilities/declared", import.meta.url)),
      { config: { native: { android: { namespace: "dev.declared" } } } },
    );
    const [library] = packages;
    if (library == null) throw new Error("nothing linked");
    const linked = {
      ...app.linked,
      packages,
      ios: {
        ...app.linked.ios,
        pushService: true,
        frameworks: ["CoreNFC"],
        resources: ["/app/Shaders.metal", "/app/Sounds"],
        extensions: [{ kind: "intents" as const, sources: intents }],
      },
    };
    const project = path.join(folder, "project");
    generateIosProject(
      { ...app, linked },
      { directory: stubHost(folder), checkout: null, version: "0" },
      project,
    );
    const xcodeproj = path.join(project, `${app.product}.xcodeproj`);
    execFileSync("xcrun", ["xcprojformatter", "--input", xcodeproj], {
      stdio: "pipe",
    });
    const listed = JSON.parse(
      execFileSync(
        "xcodebuild",
        [
          "-list",
          "-json",
          "-project",
          xcodeproj,
          `-IDECustomDerivedDataLocation=${path.join(folder, "derived")}`,
          "-IDEPackageSupportDisableManifestSandbox=YES",
        ],
        { cwd: project, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    ) as { project: { targets: Array<string>; configurations: Array<string> } };
    expect(listed.project.targets).toEqual([
      app.product,
      "NativiumImports",
      library.module,
      "Intents",
      "NativiumPush",
    ]);
    expect(listed.project.configurations).toEqual(["Debug", "Release"]);
    const generated = path.join(project, "Generated");
    expect(
      readFileSync(
        path.join(
          generated,
          "Packages",
          library.module,
          "Implementations+Nativium.swift",
        ),
        "utf8",
      ),
    ).toContain("AgendaModule.self as any AgendaSpec.Type");
    expect(
      readFileSync(path.join(generated, "Modules.swift"), "utf8"),
    ).toContain(`  ${library.module}.registerNativium()\n`);
    const written = JSON.parse(
      readFileSync(path.join(xcodeproj, "project.xcproj"), "utf8"),
    ) as { files: Array<Record<string, unknown>> };
    expect(written.files).toContainEqual({
      path: "/app/Shaders.metal",
      "target-membership": [`${app.product}/compile-sources`],
    });
    expect(written.files).toContainEqual({
      path: "/app/Sounds",
      "target-membership": [`${app.product}/resources`],
    });
    const info = readFileSync(
      path.join(project, "Generated", "Targets", app.product, "Info.plist"),
      "utf8",
    );
    expect(info).toContain("<key>CFBundleExecutable</key>");
    expect(info).toContain("<key>NSLocationWhenInUseUsageDescription</key>");
    const entitlements = readFileSync(
      path.join(
        project,
        "Generated",
        "Targets",
        "NativiumPush",
        "NativiumPush.entitlements",
      ),
      "utf8",
    );
    expect(entitlements).toContain(`<string>group.${app.id}</string>`);
  },
  120_000,
);
