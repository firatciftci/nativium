import type { HapticImpactStyle, HapticNotificationType } from "./haptics.ts";

export type { HapticImpactStyle, HapticNotificationType } from "./haptics.ts";

const IMPACTS: Record<HapticImpactStyle, Array<number>> = {
  light: [10],
  medium: [20],
  heavy: [30],
  soft: [15],
  rigid: [10],
};

const NOTIFICATIONS: Record<HapticNotificationType, Array<number>> = {
  success: [20, 60, 20],
  warning: [30, 80, 30],
  error: [30, 60, 30, 60, 30],
};

function vibrate(pattern: Array<number>): void {
  if (typeof navigator !== "undefined" && "vibrate" in navigator)
    navigator.vibrate(pattern);
}

export class Haptics {
  get supported(): boolean {
    return typeof navigator !== "undefined" && "vibrate" in navigator;
  }

  impact(style: HapticImpactStyle = "medium"): void {
    vibrate(IMPACTS[style]);
  }

  notification(type: HapticNotificationType = "success"): void {
    vibrate(NOTIFICATIONS[type]);
  }

  selection(): void {
    vibrate([5]);
  }
}

export const haptics: Haptics = new Haptics();
