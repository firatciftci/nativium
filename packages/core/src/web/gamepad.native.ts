import type { Event, Int } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export type GamepadVibration = "none" | "dual-rumble" | "trigger-rumble";

export interface GamepadButtonState {
  value: number;
  pressed: boolean;
}

export interface GamepadState {
  index: Int;
  id: string;
  isStandard: boolean;
  axes: Array<number>;
  buttons: Array<GamepadButtonState>;
  vibration: GamepadVibration;
}

export interface GamepadHost {
  activate(isActive: boolean): void;
  sample(): Array<GamepadState>;
  vibrate(
    index: Int,
    strong: number,
    weak: number,
    leftTrigger: number,
    rightTrigger: number,
  ): void;
  changed: Event<number>;
}

export default defineModule<GamepadHost>("sn.gamepad", {});
