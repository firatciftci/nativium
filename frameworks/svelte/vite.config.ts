import { svelte } from "@sveltejs/vite-plugin-svelte";
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [svelte(), nativium()] });
