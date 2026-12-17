import type { BuildManifest } from "@nativium/core/internal/build";
import { BUILD_MANIFEST } from "@nativium/core/internal/build";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { App } from "./build.ts";
import type { NativePlatform } from "./hosts.ts";
import { write } from "./hosts.ts";

const MEDIA = {
  ios: ["Photos or Videos", "Audio Data"],
  android: ["Photos", "Videos", "Voice or sound recordings"],
};

const DATA_TYPES: Record<string, Record<NativePlatform, Array<string>>> = {
  geolocation: {
    ios: ["Precise Location", "Coarse Location"],
    android: ["Precise location", "Approximate location"],
  },
  contacts: { ios: ["Contacts"], android: ["Contacts"] },
  "media-capture": MEDIA,
  "media-recorder": MEDIA,
  webrtc: MEDIA,
  "speech-recognition": {
    ios: ["Audio Data"],
    android: ["Voice or sound recordings"],
  },
  credentials: {
    ios: ["Email Address", "User ID"],
    android: ["Email address", "User IDs"],
  },
  push: { ios: ["Device ID"], android: ["Device or other IDs"] },
  "digital-goods": { ios: ["Purchase History"], android: ["Purchase history"] },
};

const INTRO = {
  ios: "# App Privacy draft\n\n`nativium build` wrote this draft of the App Privacy answers in App Store Connect from the web APIs that your app's code calls. Apple asks only about data that leaves the device. If your app, or a library in it, sends this data to a server, declare the data type. If the data stays on the device, leave it out. You answer the rest of each question yourself: what you use the data for, whether you link it to the user, and whether you use it for tracking.",
  android:
    "# Data safety draft\n\n`nativium build` wrote this draft of the Data safety form in Google Play Console from the web APIs that your app's code calls. Google asks only about data that leaves the device. If your app, or a library in it, sends this data to a server, declare the data type. Leave it out if the data stays on the device. You answer the rest of each question yourself: whether you share the data, whether you process it ephemerally, and what you use it for.",
};

const EXPORT_COMPLIANCE =
  "## Export compliance\n\nThe app's `Info.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, which tells App Store Connect that the app uses no encryption beyond the exempt kinds, such as HTTPS and the Web Crypto API. If your app uses other encryption, set the key to `true` in `ios.info` and answer the export compliance questions in App Store Connect.";

export function privacyDraft(
  families: BuildManifest["capabilities"]["families"],
  platform: NativePlatform,
): string {
  const rows: Array<string> = [];
  for (const [family, types] of Object.entries(DATA_TYPES)) {
    const locations = families[family];
    if (locations == null) continue;
    const places = locations
      .map(({ file, line }) => `\`${file}:${line}\``)
      .join(", ");
    rows.push(`| ${types[platform].join(", ")} | ${family} | ${places} |`);
  }
  return [
    INTRO[platform],
    rows.length === 0
      ? "Your app's code calls no web API that reads personal data."
      : [
          "| Data type | Web API | Called from |",
          "| --------- | ------- | ----------- |",
          ...rows,
        ].join("\n"),
    "Data that your app reads in other ways, such as text that the user types into a form, isn't listed here.",
    ...(platform === "ios" ? [EXPORT_COMPLIANCE] : []),
  ].join("\n\n");
}

export function writePrivacyDraft(app: App, platform: NativePlatform): string {
  const { capabilities } = JSON.parse(
    readFileSync(path.join(app.bundle, BUILD_MANIFEST), "utf8"),
  ) as BuildManifest;
  const file = path.join(app.root, "dist", platform, "privacy.md");
  write(file, `${privacyDraft(capabilities.families, platform)}\n`);
  return file;
}
