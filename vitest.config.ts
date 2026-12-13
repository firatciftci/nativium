import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";
import { nativium } from "./packages/vite/src/index.ts";

const CUSTOM_ELEMENT = /<svelte:options\s[^>]*\bcustomElement\b/;

export default defineConfig({
  plugins: [
    svelte({
      dynamicCompileOptions: ({ code }) =>
        CUSTOM_ELEMENT.test(code) ? { customElement: true } : undefined,
    }),
    nativium(),
  ],
  test: {
    globalSetup: [
      "scripts/test-binding.ts",
      "scripts/test-chromium.ts",
      "packages/cli/test/frameworks/release.ts",
    ],
    setupFiles: ["scripts/test-watchdog.ts"],
    css: { include: [/@awesome\.me\/webawesome/] },
    server: {
      deps: { inline: ["bits-ui", "vaul-svelte", "svelte-toolbelt", "runed"] },
    },
    include: [
      "packages/*/test/**/*.test.ts",
      "tools/*/test/**/*.test.ts",
      "apps/*/src/**/*.test.{ts,tsx}",
      "scripts/*.test.ts",
    ],
  },
});
