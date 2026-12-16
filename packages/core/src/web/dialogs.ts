import type { Host } from "#host";
import { nativeHost } from "#connection";
import { logError } from "./messaging.ts";
import { isPrerendering } from "./prerender.ts";

type Kind = "alert" | "confirm" | "prompt";

export type DialogScope = {
  isClosed: () => boolean;
  isSandboxed: () => boolean;
};

const KINDS: Record<Kind, number> = { alert: 0, confirm: 1, prompt: 2 };
const HOST = "__nativium";

const unloading: Array<string> = [];
const paused: {
  host: Host | null;
  queue: Array<[PropertyKey, Array<unknown>]>;
  replaying: Array<[PropertyKey, Array<unknown>]>;
  isShowing: boolean;
} = { host: null, queue: [], replaying: [], isShowing: false };

export function whileUnloading<T>(type: string, run: () => T): T {
  unloading.push(type);
  try {
    return run();
  } finally {
    unloading.pop();
  }
}

function text(value: unknown): string {
  if (typeof value === "symbol")
    throw new TypeError("Cannot convert a Symbol value to a string");
  return String(value);
}

function optional(value: unknown): string {
  return value === undefined ? "" : text(value);
}

function isBlocked(kind: Kind, message: string, scope: DialogScope): boolean {
  if (scope.isClosed() || isPrerendering() || paused.isShowing) return true;
  if (scope.isSandboxed()) {
    logError(
      `Ignored call to '${kind}()'. The document is sandboxed, and the 'allow-modals' keyword is not set.`,
    );
    return true;
  }
  const during = unloading.at(-1);
  if (during == null) return false;
  logError(`Blocked ${kind}('${message}') during ${during}.`);
  return true;
}

function pause(): void {
  const host = nativeHost();
  if (host == null || paused.host != null) return;
  paused.host = host;
  Reflect.set(
    globalThis,
    HOST,
    new Proxy(host, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name);
        if (name === "dialogResume" || typeof value !== "function")
          return value;
        return (...args: Array<unknown>) => {
          paused.queue.push([name, args]);
        };
      },
    }),
  );
}

function hasMoreToReplay(): boolean {
  const { host } = paused;
  if (host != null) {
    Reflect.set(globalThis, HOST, host);
    paused.host = null;
    paused.replaying = paused.queue;
    paused.queue = [];
  }
  const next = paused.replaying.shift();
  if (next == null) return false;
  const [name, args] = next;
  const target = nativeHost();
  const handler: unknown = target == null ? null : Reflect.get(target, name);
  if (typeof handler === "function") Reflect.apply(handler, target, args);
  return paused.replaying.length > 0;
}

export function installDialogHost(host: Host): void {
  host.dialogPause = pause;
  host.dialogResume = hasMoreToReplay;
}

function show(kind: Kind, message: string, value: string): string | null {
  const host = nativeHost();
  if (host?.dialog == null) return null;
  paused.isShowing = true;
  try {
    return host.dialog(KINDS[kind], message, value, location.host);
  } finally {
    paused.isShowing = false;
  }
}

export function dialogs(scope: DialogScope): {
  alert: (...args: Array<unknown>) => void;
  confirm: (...args: Array<unknown>) => boolean;
  prompt: (...args: Array<unknown>) => string | null;
} {
  return {
    alert(...args: Array<unknown>): void {
      const message = args.length === 0 ? "" : text(args[0]);
      if (!isBlocked("alert", message, scope)) show("alert", message, "");
    },
    confirm(...args: Array<unknown>): boolean {
      const message = optional(args[0]);
      return (
        !isBlocked("confirm", message, scope) &&
        show("confirm", message, "") != null
      );
    },
    prompt(...args: Array<unknown>): string | null {
      const message = optional(args[0]);
      if (isBlocked("prompt", message, scope)) return null;
      return show("prompt", message, optional(args[1]));
    },
  };
}
