import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      permissions: { calendar: "Plan your week" },
      native: { android: { namespace: "dev.nativium.declared" } },
    }),
  ],
});
