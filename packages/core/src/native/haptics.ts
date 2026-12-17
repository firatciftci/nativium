import type {
  HapticImpactStyle,
  HapticNotificationType,
} from "#web/haptics.native";
import Native from "#web/haptics.native";

export class Haptics {
  get supported(): boolean {
    return Native.supported;
  }

  impact(style: HapticImpactStyle = "medium"): void {
    if (Native.supported) Native.impact(style);
  }

  notification(type: HapticNotificationType = "success"): void {
    if (Native.supported) Native.notification(type);
  }

  selection(): void {
    if (Native.supported) Native.selection();
  }
}

export const haptics: Haptics = new Haptics();

export {
  type HapticImpactStyle,
  type HapticNotificationType,
} from "#web/haptics.native";
