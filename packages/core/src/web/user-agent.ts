import manifest from "@nativium/core/package.json" with { type: "json" };
import { idl, slotted } from "./idl.ts";

export type DeviceSystem = { os: string; browser: string; model: string };

type Brand = { brand: string; version: string };

type HighEntropyValues = {
  architecture: string;
  bitness: string;
  formFactors: Array<string>;
  fullVersionList: Array<Brand>;
  model: string;
  platformVersion: string;
  uaFullVersion: string;
  wow64: boolean;
};

export type ClientHints = {
  brands: Array<Brand>;
  mobile: boolean;
  platform: string;
  high: HighEntropyValues;
};

export type BrowserIdentity = {
  userAgent: string;
  appVersion: string;
  platform: string;
  vendor: string;
  hints: ClientHints | null;
};

export const DEVICE_SYSTEMS: Record<"android" | "ios", DeviceSystem> = {
  android: { os: "17", browser: "145.0.7632.218", model: "" },
  ios: { os: "18_6", browser: "26.0", model: "" },
};

const identity: { source: (() => BrowserIdentity) | null } = { source: null };

export function setIdentitySource(source: () => BrowserIdentity): void {
  identity.source = source;
}

export function currentIdentity(): BrowserIdentity | null {
  return identity.source?.() ?? null;
}

const GREASE_CHARACTERS = [
  " ",
  "(",
  ":",
  "-",
  ".",
  "/",
  ")",
  ";",
  "=",
  "?",
  "_",
];
const GREASE_VERSIONS = ["8", "99", "24"];
const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
const HINTS = [
  "architecture",
  "bitness",
  "formFactors",
  "fullVersionList",
  "model",
  "platformVersion",
  "uaFullVersion",
  "wow64",
] as const;

function brandList(
  major: number,
  version: string,
  isFull: boolean,
): Array<Brand> {
  const greased = GREASE_VERSIONS[major % GREASE_VERSIONS.length] ?? "";
  const list: Array<Brand> = [
    {
      brand: `Not${GREASE_CHARACTERS[major % GREASE_CHARACTERS.length]}A${GREASE_CHARACTERS[(major + 1) % GREASE_CHARACTERS.length]}Brand`,
      version: isFull ? `${greased}.0.0.0` : greased,
    },
    { brand: "Chromium", version },
    { brand: "Google Chrome", version },
  ];
  const order = ORDERS[major % ORDERS.length] ?? [0, 1, 2];
  const shuffled: Array<Brand> = [];
  for (const [index, entry] of list.entries())
    shuffled[order[index] ?? index] = entry;
  return shuffled;
}

export function browserIdentity(
  profile: "android" | "ios",
  system: DeviceSystem,
): BrowserIdentity {
  const suffix = ` Nativium/${manifest.version}`;
  if (profile === "ios") {
    const userAgent = `Mozilla/5.0 (iPhone; CPU iPhone OS ${system.os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${system.browser} Mobile/15E148 Safari/604.1${suffix}`;
    return {
      userAgent,
      appVersion: userAgent.slice("Mozilla/".length),
      platform: "iPhone",
      vendor: "Apple Computer, Inc.",
      hints: null,
    };
  }
  const major = Number(system.browser.split(".", 1)[0]) || 0;
  const userAgent = `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36${suffix}`;
  const parts = system.os.split(".").map((part) => Number(part) || 0);
  while (parts.length < 3) parts.push(0);
  return {
    userAgent,
    appVersion: userAgent.slice("Mozilla/".length),
    platform: "Linux armv81",
    vendor: "Google Inc.",
    hints: {
      brands: brandList(major, String(major), false),
      mobile: true,
      platform: "Android",
      high: {
        architecture: "",
        bitness: "",
        formFactors: ["Mobile"],
        fullVersionList: brandList(major, system.browser, true),
        model: system.model,
        platformVersion: parts.slice(0, 3).join("."),
        uaFullVersion: system.browser,
        wow64: false,
      },
    },
  };
}

const UA_DATA = Symbol("NavigatorUAData");
const hintSlots = slotted<ClientHints>();

function copied(list: Array<Brand>): Array<Brand> {
  return list.map((entry) => ({ brand: entry.brand, version: entry.version }));
}

export class NavigatorUAData {
  constructor(token?: symbol, hints?: ClientHints) {
    if (token !== UA_DATA || hints == null)
      throw new TypeError("Illegal constructor");
    hintSlots.slots.set(this, hints);
  }

  get brands(): ReadonlyArray<Brand> {
    return Object.freeze(copied(hintSlots.slot(this).brands));
  }

  get mobile(): boolean {
    return hintSlots.slot(this).mobile;
  }

  get platform(): string {
    return hintSlots.slot(this).platform;
  }

  async getHighEntropyValues(
    hints: Iterable<unknown>,
  ): Promise<Record<string, unknown>> {
    const data = hintSlots.slot(this);
    const values: Record<string, unknown> = {
      brands: copied(data.brands),
      mobile: data.mobile,
      platform: data.platform,
    };
    for (const requested of hints) {
      const hint = String(requested);
      if (!(HINTS as ReadonlyArray<string>).includes(hint)) continue;
      const value = data.high[hint as keyof HighEntropyValues];
      values[hint] = Array.isArray(value)
        ? value.map((entry: Brand | string) =>
            typeof entry === "string" ? entry : { ...entry },
          )
        : value;
    }
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(values).toSorted(
      (a, b) => Number(a > b) - Number(a < b),
    );
    for (const key of keys) sorted[key] = values[key];
    return sorted;
  }

  toJSON(): Record<string, unknown> {
    const hints = hintSlots.slot(this);
    return {
      brands: copied(hints.brands),
      mobile: hints.mobile,
      platform: hints.platform,
    };
  }
}

idl(NavigatorUAData);

export function navigatorUAData(hints: ClientHints): NavigatorUAData {
  return new NavigatorUAData(UA_DATA, hints);
}

export function deviceMemory(physicalMiB: number | undefined): number | null {
  if (physicalMiB == null || physicalMiB <= 0) return null;
  let lower = 1;
  while (lower * 2 <= physicalMiB) lower *= 2;
  const upper = lower * 2;
  const nearest = physicalMiB - lower <= upper - physicalMiB ? lower : upper;
  return Math.min(8, Math.max(1, nearest / 1024));
}
