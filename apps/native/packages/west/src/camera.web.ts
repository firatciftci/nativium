import type { WebModule } from "@nativium/core/native";
import type { Camera } from "./camera.native.ts";

export default {
  describe: (options) => `west web ${options.west}`,
} satisfies WebModule<Camera>;
