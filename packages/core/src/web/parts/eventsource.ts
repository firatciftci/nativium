import { EventSource } from "eventsource";

for (const [name, value] of [
  ["CONNECTING", 0],
  ["OPEN", 1],
  ["CLOSED", 2],
] as const)
  Object.defineProperty(EventSource.prototype, name, {
    value,
    writable: false,
    enumerable: true,
    configurable: false,
  });

export { EventSource } from "eventsource";
