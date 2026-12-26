import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [nativium({ entry: "/main.js" })],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: "shared", test: /config\.js$/ }] },
      },
    },
  },
});
