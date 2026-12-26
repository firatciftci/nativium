import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({ permissions: { "local-network": "Find your printer" } }),
  ],
});
