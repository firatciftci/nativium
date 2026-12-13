import { svelte } from "@nativium/svelte/vite";
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";
import { api } from "./api.ts";

export default defineConfig({ plugins: [svelte(), nativium(), api()] });
