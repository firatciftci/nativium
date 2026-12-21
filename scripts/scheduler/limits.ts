export const RUN_LIMITS = {
  gate: 900,
  fast: 1800,
  device: 1200,
  background: 3600,
} as const;

export const LIMIT_CEILINGS = { ...RUN_LIMITS, device: 14_400 } as const;

export const DEVICE_MEMORY: Record<string, number> = {
  android: 7300,
  ios: 4500,
};
export const PHONE_KEEP: Record<string, Array<string>> = {
  "sn-iphone-11": ["dev.nativium.verify"],
  "sn-pixel-6a": [],
};
