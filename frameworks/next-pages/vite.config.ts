import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";
import vinext from "vinext";

export default defineConfig({
  plugins: [vinext(), nativium({ app: { origin: "http://localhost:5313" } })],
});
