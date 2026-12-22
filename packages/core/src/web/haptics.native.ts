import { defineHostModule as defineModule } from "#native/module";

export type HapticImpactStyle = "light" | "medium" | "heavy" | "soft" | "rigid";

export type HapticNotificationType = "success" | "warning" | "error";

export interface HapticsHost {
  impact(style: HapticImpactStyle): void;
  notification(type: HapticNotificationType): void;
  selection(): void;
}

export default defineModule<HapticsHost>("sn.haptics", {});
