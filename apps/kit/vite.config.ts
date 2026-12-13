import { sveltekit } from "@nativium/sveltekit/vite";
import { nativium } from "@nativium/vite";
import adapter from "@sveltejs/adapter-node";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() }), nativium()],
  server: { port: 5880, strictPort: true },
});
