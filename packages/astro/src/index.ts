import type { AstroIntegration } from "astro";
import { nativium as plugins } from "@nativium/vite";
import { CLIENT_TYPES, NATIVE } from "@nativium/vite/integration";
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
                build: { copyPublicDir: true },
                optimizeDeps: { entries: [`${src}/**/*.{jsx,tsx,vue,svelte}`] },
              },
            },
          },
        });
      },
      "astro:config:done": ({ injectTypes }) => {
        injectTypes({
          filename: "client.d.ts",
          content: `/// <reference path=${JSON.stringify(CLIENT_TYPES)} />\n`,
        });
      },
    },
  };
}
