import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";
import { copyApp, root } from "./release.ts";

const FILES = {
  "package.json": '{ "type": "module" }',
  "vite.config.js":
    'import tailwindcss from "@tailwindcss/vite";\nexport default { plugins: [tailwindcss()] };\n',
  "index.html": '<script type="module" src="/main.js"></script>',
  "main.js": 'import "./main.css";\ndocument.body.className = "pt-[12px]";\n',
  "main.css": '@import "tailwindcss";\n',
};

it("copies an app so that Tailwind reads the app's own files, and none of its packages", async () => {
  mkdirSync(path.join(root, ".nativium"), { recursive: true });
  const folder = mkdtempSync(path.join(root, ".nativium/release-copy-"));
  try {
    const app = path.join(folder, "app");
    const dependency = path.join(folder, "dependency");
    const modules = path.join(app, "node_modules");
    mkdirSync(path.join(modules, "@tailwindcss"), { recursive: true });
    mkdirSync(dependency);
    writeFileSync(
      path.join(dependency, "index.js"),
      'export const name = "pt-[1234px]";\n',
    );
    symlinkSync(dependency, path.join(modules, "dependency"));
    for (const name of ["tailwindcss", "@tailwindcss/vite"])
      symlinkSync(
        realpathSync(path.join(root, "apps/lab/node_modules", name)),
        path.join(modules, name),
      );
    for (const [file, text] of Object.entries(FILES))
      writeFileSync(path.join(app, file), text);
    const copy = path.join(folder, "copy");
    copyApp(app, copy);
    await build({ root: copy, logLevel: "silent" });
    const assets = path.join(copy, "dist/assets");
    const styles = readdirSync(assets)
      .filter((file) => file.endsWith(".css"))
      .map((file) => readFileSync(path.join(assets, file), "utf8"))
      .join("");
    expect(styles).toContain("padding-top:12px");
    expect(styles).not.toContain("1234px");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);
