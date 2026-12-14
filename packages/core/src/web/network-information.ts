import type { NetworkReading } from "./device.native.ts";
import { Event, EventTarget, withEventHandlers } from "./events.ts";
import { idl, slotted } from "./idl.ts";

type Connection = {
  type: string;
  effectiveType: string;
  rtt: number;
  downlink: number;
  downlinkMax: number;
  saveData: boolean;
};

const INTERNAL = Symbol("NetworkInformation");

function connectionOf(reading: NetworkReading): Connection {
  const rtt = Math.min(3000, Math.round(reading.rtt / 25) * 25);
  const kbps = Math.round((reading.downlink * 1000) / 25) * 25;
  return {
    type: reading.type,
    effectiveType:
      reading.rtt >= 2010
        ? "slow-2g"
        : reading.rtt >= 1420
          ? "2g"
          : reading.rtt >= 272
            ? "3g"
            : "4g",
    rtt,
    downlink: Math.min(10, kbps / 1000),
    downlinkMax: reading.downlinkMax,
    saveData: reading.saveData,
  };
}

const connections = slotted<Connection>();

export class NetworkInformation extends EventTarget {
  declare onchange: ((event: Event) => void) | null;
  declare ontypechange: ((event: Event) => void) | null;

  constructor(token?: symbol, reading?: NetworkReading) {
    super();
    if (token !== INTERNAL || reading == null)
      throw new TypeError(
        "Failed to construct 'NetworkInformation': Illegal constructor",
      );
    connections.slots.set(this, connectionOf(reading));
  }

  get type(): string {
    return connections.slot(this).type;
  }

  get effectiveType(): string {
    return connections.slot(this).effectiveType;
  }

  get rtt(): number {
    return connections.slot(this).rtt;
  }

  get downlink(): number {
    return connections.slot(this).downlink;
  }

  get downlinkMax(): number {
    return connections.slot(this).downlinkMax;
  }

  get saveData(): boolean {
    return connections.slot(this).saveData;
  }
}

withEventHandlers(NetworkInformation, ["change", "typechange"]);
idl(NetworkInformation);

export function networkInformation(
  reading: NetworkReading,
): NetworkInformation {
  return new NetworkInformation(INTERNAL, reading);
}

export function updateNetwork(
  info: NetworkInformation,
  reading: NetworkReading,
): void {
  const state = connections.slot(info);
  const next = connectionOf(reading);
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  const isTypeChanged = next.type !== state.type;
  Object.assign(state, next);
  info.dispatchEvent(new Event("change"));
  if (isTypeChanged) info.dispatchEvent(new Event("typechange"));
}
