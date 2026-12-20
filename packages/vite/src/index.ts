import type { Plugin } from "vite";
import type { NativiumOptions } from "./plugins.ts";
import { devServer } from "./dev-server.ts";
import { transformPlugins } from "./plugins.ts";

export { type IntlOptions } from "./intl.ts";
export type {
  AndroidProject,
  AppConfig,
  AppOptions,
  IosProject,
  PlistValue,
  XcodeFile,
  XcodeProject,
} from "@nativium/core/internal/build";

export async function nativium(
  options: NativiumOptions = {},
): Promise<Array<Plugin>> {
  return transformPlugins(options, devServer);
}
