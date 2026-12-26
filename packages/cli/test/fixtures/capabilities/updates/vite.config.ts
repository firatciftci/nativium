import { nativium } from "@nativium/vite";
import process from "node:process";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      app: {
        origin: "https://app.example.com",
        updates: {
          url: "http://localhost:8765/",
          publicKeys: (process.env.NATIVIUM_UPDATE_PUBLIC_KEYS ?? "").split(
            ",",
          ),
        },
      },
    }),
  ],
});
