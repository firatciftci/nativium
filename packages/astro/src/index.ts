import type { AstroIntegration } from "astro";
import { nativium as plugins } from "@nativium/vite";
import { NATIVE } from "@nativium/vite/integration";
import path from "node:path";
import { fileURLToPath } from "node:url";

export default function nativium(
  options: Parameters<typeof plugins>[0] = {},
): AstroIntegration {
  const loading = plugins(options);
  return {
    name: "@nativium/astro",
    hooks: {
      "astro:config:setup": async ({ config, updateConfig }) => {
        const src = path.relative(
          fileURLToPath(config.root),
          fileURLToPath(config.srcDir),
        );
        updateConfig({
          vite: {
            plugins: [await loading],
            environments: {
              [NATIVE]: {
                optimizeDeps: { entries: [`${src}/**/*.{jsx,tsx,vue,svelte}`] },
              },
            },
          },
        });
      },
    },
  };
}
