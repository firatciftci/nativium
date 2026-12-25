import { nativium } from "@nativium/vite";
import { env } from "node:process";
import { defineConfig } from "vite";

const number = env.APP_BUILD_NUMBER;

export default defineConfig({
  plugins: [
    nativium({ app: number == null ? {} : { buildNumber: Number(number) } }),
  ],
});
