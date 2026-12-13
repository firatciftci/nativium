import { nativium } from "@nativium/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), nativium({ entry: "/src/main.tsx" })],
});
