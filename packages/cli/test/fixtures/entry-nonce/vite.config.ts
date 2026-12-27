import { nativium } from "@nativium/vite";
import { env } from "node:process";
import { defineConfig } from "vite";

const headers = { "Content-Security-Policy": env.POLICY };

export default defineConfig({
  plugins: [nativium({ entry: `/${env.ENTRY}.js` })],
  html: env.CSP_NONCE == null ? {} : { cspNonce: env.CSP_NONCE },
  preview: { headers },
  server: { headers },
});
