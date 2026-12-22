import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { bundleApp } from "#build";

const PACKAGES = fileURLToPath(new URL("../../", import.meta.url));
const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function clock(folder: string, version: string): Record<string, string> {
  return {
    [`${folder}/package.json`]: JSON.stringify({
      name: "clock",
      version,
      type: "module",
      exports: "./src/clock.native.ts",
      nativium: { android: { namespace: "dev.clock" } },
    }),
    [`${folder}/src/clock.native.ts`]: `import { defineModule } from "@nativium/core/native";\nexport interface Clock { now(): number }\nexport default defineModule<Clock>("Clock", { ios: "ClockModule", android: "ClockModule" });\n`,
    [`${folder}/ios/.keep`]: "",
    [`${folder}/android/.keep`]: "",
  };
}

async function build(nested: string): Promise<unknown> {
  const root = mkdtempSync(path.join(tmpdir(), "sn-packages-"));
  roots.push(root);
  const files = {
    "package.json": JSON.stringify({
      name: "clocks",
      type: "module",
      dependencies: { clock: "2.0.0", player: "1.0.0" },
    }),
    "index.html": '<script type="module" src="/src/main.ts"></script>',
    "src/main.ts":
      'import clock from "clock";\nimport { played } from "player";\ndocument.title = String(clock.now() + played());\n',
    "vite.config.ts": `import { nativium } from ${JSON.stringify(path.join(PACKAGES, "vite", "src", "index.ts"))};\nexport default { plugins: [nativium()] };\n`,
    "node_modules/player/package.json": JSON.stringify({
      name: "player",
      version: "1.0.0",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/player/index.js":
      'import clock from "clock";\nexport const played = () => clock.now();\n',
    ...clock("node_modules/clock", "2.0.0"),
    ...clock("node_modules/player/node_modules/clock", nested),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  mkdirSync(path.join(root, "node_modules", "@nativium"));
  symlinkSync(
    path.join(PACKAGES, "core"),
    path.join(root, "node_modules", "@nativium", "core"),
    "dir",
  );
  return bundleApp(root, {
    outDir: path.join(root, "out"),
    hasBytecode: false,
  });
}

it("refuses to bundle two versions of a package with native code, and says which", async () => {
  await expect(build("1.0.0")).rejects.toThrow(
    /the app has two versions of clock, (?=.*\b1\.0\.0 )(?=.*\b2\.0\.0 ).*pnpm's overrides/,
  );
  await expect(build("2.0.0")).resolves.toMatchObject({
    linked: { packages: [{ name: "clock" }] },
  });
}, 60_000);
