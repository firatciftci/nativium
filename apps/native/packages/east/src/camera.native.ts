import { defineModule } from "@nativium/core/native";

export interface Options {
  east: string;
}

export interface Camera {
  describe(options: Options): string;
}

export default defineModule<Camera>("Camera", {
  ios: "CameraModule",
  android: "CameraModule",
  web: async () => import("./camera.web.ts"),
});
