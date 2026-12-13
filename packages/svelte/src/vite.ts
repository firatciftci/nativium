import type { Integration } from "@nativium/vite/integration";
import { svelteIntegration } from "./plugins.ts";

export function integration(): Array<Integration> {
  return [svelteIntegration()];
}
