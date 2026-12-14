import react from "@astrojs/react";
import nativium from "@nativium/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [
    react(),
    nativium({ app: { origin: "http://localhost:5355" } }),
  ],
});
