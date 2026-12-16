export type HeadlessBattery = {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
};

export type HeadlessNetwork = {
  type: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
};

type Emit = (event: string, detail: unknown) => void;

export class HeadlessDevice {
  private readonly emit: Emit;
  private readonly viewport: () => [number, number];

  readonly vibrations: Array<Array<number>> = [];
  isAwake = false;
  fullscreen: "off" | "hidden" | "navigation" = "off";
  locked: string | null = null;
  badge: number | "flag" = 0;
  battery: HeadlessBattery = {
    charging: true,
    chargingTime: 0,
    dischargingTime: Infinity,
    level: 1,
  };

  network: HeadlessNetwork = {
    type: "wifi",
    rtt: 116,
    downlink: 2.342,
    downlinkMax: Infinity,
    saveData: false,
  };

  constructor(emit: Emit, viewport: () => [number, number]) {
    this.emit = emit;
    this.viewport = viewport;
  }

  setBattery(changes: Partial<HeadlessBattery>): void {
    this.battery = { ...this.battery, ...changes };
    this.emit("batteryChanged", this.battery);
  }

  setNetwork(changes: Partial<HeadlessNetwork>): void {
    this.network = { ...this.network, ...changes };
    this.emit("networkChanged", this.network);
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      vibrate: (pattern: Array<number>) => {
        this.vibrations.push(pattern);
      },
      pictureInPicture: () => true,
      keepAwake: (isAwake: boolean) => {
        this.isAwake = isAwake;
      },
      fullscreen: (isActive: boolean, hasNavigation: boolean) => {
        if (!isActive) this.fullscreen = "off";
        else this.fullscreen = hasNavigation ? "navigation" : "hidden";
      },
      orientation: () => {
        const [width, height] = this.viewport();
        return width > height
          ? { type: "landscape-primary", angle: 90 }
          : { type: "portrait-primary", angle: 0 };
      },
      lockOrientation: async (type: string) => {
        this.locked = type;
      },
      unlockOrientation: () => {
        this.locked = null;
      },
      battery: () => this.battery,
      network: () => this.network,
      setBadge: (count: number | null) => {
        this.badge = count ?? "flag";
      },
    };
  }
}
