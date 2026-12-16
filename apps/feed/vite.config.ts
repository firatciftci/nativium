import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";
import { api } from "./api.ts";

export default defineConfig({ plugins: [nativium(), api()] });
