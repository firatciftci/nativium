import angular from "@analogjs/vite-plugin-angular";
import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [angular(), nativium()] });
