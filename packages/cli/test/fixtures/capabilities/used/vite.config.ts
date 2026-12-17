import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      permissions: {
        geolocation: {
          en: "Show nearby stores",
          fr: "Afficher les magasins proches",
        },
      },
      native: {
        ios: {
          privacy: { tracking: false },
          entitlements: {
            "com.apple.developer.associated-domains": ["applinks:example.com"],
          },
        },
        android: {
          manifest: { metaData: { "com.vendor.key": "abc" } },
          blockedPermissions: ["android.permission.READ_PHONE_STATE"],
        },
      },
      hooks: {
        ios: (project) => {
          project.project["build-settings"].SWIFT_STRICT_CONCURRENCY =
            "complete";
        },
        android: (project) => {
          project.manifest.features = [
            { name: "android.hardware.location.gps", required: false },
          ];
        },
      },
    }),
  ],
});
