import type { Host } from "#host";
import type { DeclaredPolicy } from "./csp.ts";
import type { NetworkReading } from "./device.native.ts";
import type { LocalService } from "./service-worker-local.ts";
import type { BrowserIdentity } from "./user-agent.ts";
import { NETWORK, post } from "./messaging.ts";
import { setRelay } from "./relay.ts";

export type WorkerSettings = {
  url: string;
  name: string;
  type: "classic" | "module";
  runtime: string;
  port: number;
  languages: Array<string>;
  onLine?: boolean;
  network?: NetworkReading | null;
  hardwareConcurrency?: number;
  deviceMemory?: number | null;
  notificationPermission?: NotificationPermission;
  shared?: boolean;
  intl: boolean;
  identity: BrowserIdentity | null;
  platform: string;
  crossOriginIsolated: boolean;
  webrtc?: boolean;
  policies?: Array<DeclaredPolicy>;
  responsePolicies?: Array<DeclaredPolicy>;
  service?: {
    scope: string;
    id: number;
    client: unknown;
    worker: unknown;
    permission: NotificationPermission;
    local?: LocalService;
  };
};

export const native = (globalThis as typeof globalThis & { __nativium: Host })
  .__nativium;
export const settings = JSON.parse(native.worker ?? "{}") as WorkerSettings;

export function deliverResponse(
  op: unknown,
  target: number,
  rest: Array<unknown>,
): void {
  switch (op) {
    case "responded": {
      const [status, statusText, url, headers] = rest;
      native.responded?.(
        target,
        Number(status),
        String(statusText),
        String(url),
        headers as Array<[string, string]>,
      );

      break;
    }
    case "received": {
      native.received?.(target, rest[0] as ArrayBuffer);
      break;
    }
    case "completed": {
      native.completed?.(target, rest[0] == null ? null : String(rest[0]));
      break;
    }
    // No default
  }
}

function send(event: Array<unknown>): void {
  post(settings.port, NETWORK, event, "");
}

native.baseURL = settings.url;
native.platform = settings.platform;
native.languages = settings.languages;
native.scriptBase = settings.runtime;
if (settings.service?.local == null) {
  native.request = (id, method, url, headers, body, hasCredentials) => {
    send(["request", id, method, url, headers, body, hasCredentials]);
  };
  native.cancelRequest = (id) => {
    send(["cancel", id]);
  };
}
setRelay((name, member, [id, ...args]) => {
  send(["spec", id, name, member, ...args]);
});
