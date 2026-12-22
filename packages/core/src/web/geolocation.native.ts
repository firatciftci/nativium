import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface GeolocationReading {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number;
  altitudeAccuracy: number | null;
  heading: number | null;
  speed: number | null;
  timestamp: number;
}

export interface GeolocationFailure {
  isDenied: boolean;
  message: string;
}

export interface GeolocationHost {
  start(isHighAccuracy: boolean): void;
  stop(): void;
  positioned: Event<GeolocationReading>;
  failed: Event<GeolocationFailure>;
}

export default defineModule<GeolocationHost>("sn.geolocation", {
  permissions: { geolocation: "Show where you are" },
});
