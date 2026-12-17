export { nativeAsClient } from "./as-client.ts";
export { CAPABILITIES_FILE } from "./capabilities.ts";
export type { Capabilities, Location } from "./capabilities.ts";
export { CLIENT_TYPES } from "./client-types.ts";
export type {
  Build,
  DevServer,
  Integration,
  Origin,
  Runner,
} from "./integrations.ts";
export { nativeApi, previewOrigin } from "./integrations.ts";
export type { IntegrationApi } from "./isolation.ts";
export { optimizerPlugin } from "./optimizer.ts";
export {
  type AppOptions,
  lowerCss,
  NATIVE,
  type NativeApi,
  nativeSheet,
  restrict,
  scoped,
  warnUnsupported,
} from "./plugins.ts";
export * from "./web-support.ts";
export { parseSpec, type Spec } from "@nativium/core/internal/build";
