import { svelte } from "@sveltejs/vite-plugin-svelte";
import process from "node:process";
import { defineConfig } from "vitest/config";
import { transformPlugins } from "./packages/vite/src/plugins.ts";

const CUSTOM_ELEMENT = /<svelte:options\s[^>]*\bcustomElement\b/;

export default defineConfig({
  plugins: [
    svelte({
      dynamicCompileOptions: ({ code }) =>
        CUSTOM_ELEMENT.test(code) ? { customElement: true } : undefined,
    }),
    transformPlugins(),
  ],
  test: {
    globalSetup: [
      "scripts/test-binding.ts",
      "scripts/test-chromium.ts",
      "packages/cli/test/frameworks/release.ts",
      "scripts/test-empty-run.ts",
      "scripts/test-plant-seen.ts",
    ],
    setupFiles: [
      "scripts/test-watchdog.ts",
      "scripts/test-trace-setup.ts",
      "scripts/test-cleanup.ts",
    ],
    env: { NATIVIUM_DEV_TOKEN: "the-token-every-test-shares" },
    testTimeout: 30_000,
    hookTimeout: 60_000,
    ...(process.env.NATIVIUM_TEST_WORKERS != null && {
      maxWorkers: process.env.NATIVIUM_TEST_WORKERS,
    }),
    css: {
      include: [/@awesome\.me\/webawesome/, /\/apps\/[^/]+\/src\/[^/]+\.css/],
    },
    include: [
      "packages/*/test/**/*.test.ts",
      "tools/*/test/**/*.test.ts",
      "apps/*/src/**/*.test.{ts,tsx}",
      "scripts/*.test.ts",
    ],
  },
});
