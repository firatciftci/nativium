import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      app: { name: "Native" },
      native: {
        ios: { purposes: { contacts: "NSContactsUsageDescription" } },
        android: {
          namespace: "dev.nativium.example",
          manifest: {
            permissions: [
              "android.permission.VIBRATE",
              "android.permission.READ_CONTACTS",
            ],
          },
          dependencies: ["androidx.compose.material3:material3:1.5.0"],
        },
      },
    }),
  ],
});
