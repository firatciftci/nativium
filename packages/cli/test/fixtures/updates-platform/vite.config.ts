import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({ permissions: { geolocation: "Shows what is near you" } }),
  ],
});
