import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";
import { ID, ORIGIN, pushFile } from "./kit.ts";

export default defineConfig({
  plugins: [
    nativium({
      app: { id: ID, name: "Push Check", origin: ORIGIN },
      capabilities: { include: ["background-sync"] },
      native: { android: { googleServices: pushFile("google-services.json") } },
    }),
  ],
});
