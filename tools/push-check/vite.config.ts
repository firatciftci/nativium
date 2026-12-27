import { nativium } from "@nativium/vite";
import path from "node:path";
import process from "node:process";
import { defineConfig } from "vite";
import { ID, ORIGIN, pushFile } from "./kit.ts";

const { publicDir, ...updates } = JSON.parse(
  process.env.NATIVIUM_PUSH_CHECK ?? "{}",
) as { publicDir?: string; url?: string; publicKeys?: Array<string> };
const { url, publicKeys } = updates;

export default defineConfig({
  ...(publicDir != null && { publicDir }),
  plugins: [
    nativium({
      app: {
        id: ID,
        name: "Push Check",
        origin: ORIGIN,
        ...(url != null &&
          publicKeys != null && { updates: { url, publicKeys } }),
      },
      capabilities: { include: ["background-sync"] },
      native: { android: { googleServices: pushFile("google-services.json") } },
      hooks: {
        ios: ({ plists, project }) => {
          if (url == null) return;
          project.files.push({
            kind: "folder",
            path: path.join(import.meta.dirname, "extension"),
            "target-membership": ["NativiumPush"],
          });
          Object.assign(plists.NativiumPush?.info ?? {}, {
            NSExtension: {
              NSExtensionPointIdentifier: "com.apple.usernotifications.service",
              NSExtensionPrincipalClass:
                "$(PRODUCT_MODULE_NAME).RecordedService",
            },
          });
          for (const plist of Object.values(plists))
            Object.assign(plist.info, {
              NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
              NSLocalNetworkUsageDescription: "Finds the update server",
            });
        },
      },
    }),
  ],
});
