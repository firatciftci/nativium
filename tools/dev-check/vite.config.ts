import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ app: { name: "Dev Check" } })],
});
