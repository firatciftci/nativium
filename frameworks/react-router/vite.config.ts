import { nativium } from "@nativium/vite";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    reactRouter(),
    nativium({ app: { origin: "http://localhost:5310" } }),
  ],
});
