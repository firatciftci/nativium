import type { AppConfig } from "./config.ts";

export const BUILD_MANIFEST = "nativium.json";

export const LICENSES = "licenses.json";

export type License = {
  name: string;
  version: string;
  identifier: string;
  text: string;
};

export type AppOptions = {
  name?: string;
  id?: string;
  buildNumber?: number;
  origin?: string;
  icon?: string;
  splash?: { image?: string; background?: string };
  updates?: { url: string; publicKey: string };
};

export type Location = { file: string; line: number; column: number };

export type Capabilities = {
  families: Record<string, Array<Location>>;
  linked: Array<string>;
  specs: Array<string>;
};

export type BuildManifest = {
  version: 1;
  app: AppOptions;
  config: Omit<AppConfig, "hooks">;
  capabilities: Capabilities;
};
