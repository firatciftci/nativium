import type { WebModule } from "@nativium/core/native";
import type { Camera } from "./camera.native.ts";

export default {
  describe: (options) => `east web ${options.east}`,
} satisfies WebModule<Camera>;
