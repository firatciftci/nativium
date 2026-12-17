import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  plugins: [
    nativium({
      app:
        mode === "staging"
          ? { id: "com.example.variants.staging", name: "Variants Staging" }
          : { id: "com.example.variants", name: "Variants" },
    }),
  ],
}));
