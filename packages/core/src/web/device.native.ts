import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface BatteryReading {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
}

export interface NetworkReading {
  type: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
}

export interface OrientationReading {
  type: string;
  angle: number;
}

export interface DeviceHost {
  vibrate(pattern: Array<number>): void;
  keepAwake(isAwake: boolean): void;
  fullscreen(isActive: boolean, hasNavigation: boolean): void;
  pictureInPicture(): boolean;
  orientation(): OrientationReading;
  lockOrientation(type: string): Promise<void>;
  unlockOrientation(): void;
  battery(): BatteryReading;
  network(): NetworkReading;
  setBadge(count: number | null): void;
  batteryChanged: Event<BatteryReading>;
  networkChanged: Event<NetworkReading>;
}

export default defineModule<DeviceHost>("sn.device", {});
