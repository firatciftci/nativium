import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface SocketOpened {
  id: number;
  protocol: string;
  extensions: string;
}

export interface SocketMessage {
  id: number;
  text: string | null;
  data: ArrayBuffer | null;
}

export interface SocketRef {
  id: number;
}

export interface SocketSent {
  id: number;
  size: number;
}

export interface SocketClosed {
  id: number;
  code: number;
  reason: string;
  wasClean: boolean;
}

export interface SocketsHost {
  open(id: number, url: string, protocols: Array<string>): void;
  sendText(id: number, text: string): void;
  sendBytes(id: number, data: ArrayBuffer): void;
  close(id: number, code: number | null, reason: string): void;
  opened: Event<SocketOpened>;
  received: Event<SocketMessage>;
  sent: Event<SocketSent>;
  failed: Event<SocketRef>;
  closed: Event<SocketClosed>;
}

export default defineModule<SocketsHost>("sn.sockets", {});
