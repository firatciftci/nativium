import { svelte } from "@nativium/svelte/vite";
import { nativium } from "@nativium/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tailwindcss(), svelte(), nativium()] });
