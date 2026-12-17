import { withPlatformMedia } from "@nativium/vite/internal/plugins";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const require = createRequire(
  fileURLToPath(new URL("../../create/package.json", import.meta.url)),
);
const preset = fileURLToPath(
  import.meta.resolve("@nativium/core/tailwind.css"),
);

type Compiler = { build: (candidates: Array<string>) => string };

async function compiled(candidates: Array<string>): Promise<string> {
  const tailwind = path.dirname(require.resolve("tailwindcss/package.json"));
  const { compile } = (await import(require.resolve("tailwindcss"))) as {
    compile: (
      css: string,
      options: {
        loadStylesheet: (
          id: string,
          base: string,
        ) => Promise<{ path: string; base: string; content: string }>;
      },
    ) => Promise<Compiler>;
  };
  const files: Record<string, string> = {
    "tailwindcss/theme": path.join(tailwind, "theme.css"),
    "tailwindcss/utilities": path.join(tailwind, "utilities.css"),
    "@nativium/core/tailwind.css": preset,
  };
  const compiler = await compile(
    [
      '@import "tailwindcss/theme";',
      '@import "tailwindcss/utilities";',
      '@import "@nativium/core/tailwind.css";',
    ].join("\n"),
    {
      loadStylesheet: async (id) => {
        const file = files[id];
        if (file == null) throw new Error(`no stylesheet ${id}`);
        return {
          path: file,
          base: path.dirname(file),
          content: readFileSync(file, "utf8"),
        };
      },
    },
  );
  return compiler.build(candidates);
}

it("gives Tailwind platform variants over the platform custom media and semantic color tokens", async () => {
  const css = await compiled([
    "ios:text-ios-label",
    "android:bg-md-primary",
    "native:p-1",
    "web:p-2",
  ]);
  const native = withPlatformMedia(css, "app.css", true);
  expect(native).toMatch(
    /@media \(-nativium-platform: ios\) \{\s*\.ios\\:text-ios-label \{\s*color: -apple-system-label;/,
  );
  expect(native).toMatch(
    /@media \(-nativium-platform: android\) \{\s*\.android\\:bg-md-primary \{\s*background-color: var\(--md-sys-color-primary\);/,
  );
  expect(native).toMatch(/@media \(width >= 0\) \{\s*\.native\\:p-1 \{/);
  expect(native).toMatch(/@media \(width < 0\) \{\s*\.web\\:p-2 \{/);
  const web = withPlatformMedia(css, "app.css", false);
  expect(web).toMatch(/@media \(width >= 0\) \{\s*\.web\\:p-2 \{/);
  expect(web).not.toContain("nativium-platform");
  expect(web).not.toMatch(/\(--(?:ios|android|native|web)\)/);
});
