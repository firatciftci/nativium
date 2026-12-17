import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      app: { id: "dev.nativium.check", name: "Nativium Check" },
      native: { ios: { storeKit: "Products.storekit" } },
    }),
  ],
});
