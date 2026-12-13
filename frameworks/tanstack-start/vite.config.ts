import { nativium } from "@nativium/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tanstackStart(),
    react(),
    nativium({ app: { origin: "http://localhost:5311" } }),
  ],
});
