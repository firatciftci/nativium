import type { WebModule } from "@nativium/core/native";
import type { Contacts } from "./contacts.native.ts";

export default {
  count: async () => 0,
  permissionState: async () => "denied",
  requestPermission: async () => "denied",
} satisfies WebModule<Contacts>;
