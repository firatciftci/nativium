import { svelte } from "@nativium/svelte/vite";
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [svelte(), nativium({ app: { name: "Native" } })],
});
