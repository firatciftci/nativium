import { defineConfig } from "vitest/config";
import { svelte } from "./packages/svelte/src/vite.ts";
import { nativium } from "./packages/vite/src/index.ts";

export default defineConfig({
  plugins: [svelte(), nativium()],
  test: {
    globalSetup: ["scripts/test-binding.ts", "scripts/test-chromium.ts"],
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
