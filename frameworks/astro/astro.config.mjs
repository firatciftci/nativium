import node from "@astrojs/node";
import react from "@astrojs/react";
import nativium from "@nativium/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  security: { csp: true },
  integrations: [
    react(),
    nativium({ app: { origin: "http://localhost:5350" } }),
  ],
});
