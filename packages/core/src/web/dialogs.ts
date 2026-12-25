import type { Host } from "#host";
import { nativeHost } from "#connection";
import { report } from "./events.ts";
import { logError } from "./messaging.ts";
import { isPrerendering } from "./prerender.ts";

type Kind = "alert" | "confirm" | "prompt";

export type DialogScope = {
  isClosed: () => boolean;
  isSandboxed: () => boolean;
};

const KINDS: Record<Kind, number> = { alert: 0, confirm: 1, prompt: 2 };

const DIRECT = new Set<PropertyKey>([
  "dialogPause",
  "dialogResume",
  "nativeError",
]);

const unloading: Array<string> = [];
const paused: {
  queue: Array<[PropertyKey, Array<unknown>]>;
  isShowing: boolean;
} = { queue: [], isShowing: false };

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

function isAwaited(
  host: Host,
  name: PropertyKey,
  [id]: Array<unknown>,
): boolean {
  if (paused.isShowing || host.isInPageCall?.() !== true) return false;
  return (
    name === "nativeInvoke" ||
    (name === "nativeEmit" && host.nativeAnswers?.(Number(id)) === true)
  );
}

function pause(host: Host): void {
  host.paused ??= new Proxy(host, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== "function" || DIRECT.has(name)) return value;
      return (...args: Array<unknown>): unknown => {
        if (isAwaited(target, name, args))
          return Reflect.apply(value, target, args);
        paused.queue.push([name, args]);
        return undefined;
      };
    },
  });
}

function hasMoreToReplay(host: Host): boolean {
  delete host.paused;
  const next = paused.queue.shift();
  if (next == null) return false;
  const [name, args] = next;
  const handler: unknown = Reflect.get(host, name);
  try {
    if (typeof handler === "function") Reflect.apply(handler, host, args);
  } catch (error) {
    report(error);
  }
  return paused.queue.length > 0;
}

export function installDialogHost(host: Host): void {
  host.dialogPause = () => {
    pause(host);
  };
  host.dialogResume = () => hasMoreToReplay(host);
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
