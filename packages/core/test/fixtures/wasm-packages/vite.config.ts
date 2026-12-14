import { nativium } from "@nativium/vite";

export default {
  plugins: [nativium({ entry: "/main.ts" })],
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
};
