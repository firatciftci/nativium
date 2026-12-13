import { nativium } from "@nativium/vite";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [solid(), nativium({ entry: "/src/main.tsx" })],
});
