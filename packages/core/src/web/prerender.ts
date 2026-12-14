import type { Host } from "#host";
import { nativeHost } from "#connection";

type Activation = {
  reload: () => void;
  visible: () => void;
  changed: () => void;
  focus: () => void;
};

type State = {
  isPrerendering: boolean | null;
  activationStart: number;
  waiting: Set<() => void>;
  before: Array<() => void>;
};

const SHARED = Symbol.for("nativium.prerender");

const state = ((): State => {
  const existing: unknown = Reflect.get(globalThis, SHARED);
  if (existing != null) return existing as State;
  const created: State = {
    isPrerendering: null,
    activationStart: 0,
    waiting: new Set(),
    before: [],
  };
  Reflect.set(globalThis, SHARED, created);
  return created;
})();

export function beforeActivation(run: () => void): void {
  if (isPrerendering()) state.before.push(run);
}

const abandon: { run: () => void } = { run: () => {} };

export function abandonPrerender(): void {
  if (isPrerendering()) abandon.run();
}

export function isPrerendering(): boolean {
  if (state.isPrerendering != null) return state.isPrerendering;
  const host = nativeHost();
  if (host == null) return false;
  state.isPrerendering = host.prerendering === true;
  return state.isPrerendering;
}

export function activationStart(): number {
  return state.activationStart;
}

export function whenActivated(run: () => void): () => void {
  if (!isPrerendering()) {
    run();
    return () => {};
  }
  const once = (): void => {
    run();
  };
  state.waiting.add(once);
  return () => {
    state.waiting.delete(once);
  };
}

export async function activated(): Promise<void> {
  if (!isPrerendering()) return;
  await new Promise<void>((resolve) => {
    whenActivated(resolve);
  });
}

export function installPrerender(
  host: Host,
  now: () => number,
  { reload, visible, changed, focus }: Activation,
): void {
  if (!isPrerendering()) return;
  abandon.run = () => {
    host.cancelPrerender?.(location.href);
  };
  host.activate = () => {
    if (state.isPrerendering !== true) return;
    state.activationStart = now();
    reload();
    for (const run of state.before.splice(0)) run();
    visible();
    state.isPrerendering = false;
    changed();
    const waiting = [...state.waiting];
    state.waiting.clear();
    for (const run of waiting) run();
    focus();
  };
}

type Gate = "defer" | "denied" | "security" | "false";
type Method = (...args: Array<unknown>) => unknown;

const GATES: Array<[string, string, Gate]> = [
  ["Notification", "requestPermission", "defer"],
  ["Permissions", "query", "defer"],
  ["Navigator", "getBattery", "defer"],
  ["StorageManager", "persist", "defer"],
  ["StorageManager", "estimate", "defer"],
  ["MediaDevices", "enumerateDevices", "defer"],
  ["MediaDevices", "getUserMedia", "defer"],
  ["Navigator", "requestMIDIAccess", "defer"],
  ["ScreenOrientation", "lock", "defer"],
  ["Element", "requestFullscreen", "defer"],
  ["Clipboard", "read", "denied"],
  ["Clipboard", "readText", "denied"],
  ["Clipboard", "write", "denied"],
  ["Clipboard", "writeText", "denied"],
  ["WakeLock", "request", "denied"],
  ["Navigator", "share", "denied"],
  ["IdleDetector", "requestPermission", "denied"],
  ["ContactsManager", "select", "security"],
  ["Navigator", "vibrate", "false"],
];

async function afterActivation(
  method: Method,
  self: unknown,
  args: Array<unknown>,
): Promise<unknown> {
  await activated();
  return Reflect.apply(method, self, args);
}

function whilePrerendering(
  method: Method,
  self: unknown,
  args: Array<unknown>,
  gate: Gate,
): unknown {
  switch (gate) {
    case "false": {
      return false;
    }
    case "denied": {
      return Promise.reject(
        new DOMException("The document is prerendering.", "NotAllowedError"),
      );
    }
    case "security": {
      return Promise.reject(
        new DOMException("The document is prerendering.", "SecurityError"),
      );
    }
    case "defer": {
      return afterActivation(method, self, args);
    }
  }
}

function gated(method: Method, gate: Gate): Method {
  const wrapper = {
    [method.name](this: unknown, ...args: Array<unknown>): unknown {
      if (!isPrerendering()) return Reflect.apply(method, this, args);
      return whilePrerendering(method, this, args, gate);
    },
  }[method.name];
  if (wrapper == null) return method;
  Object.defineProperty(wrapper, "length", { value: method.length });
  return wrapper;
}

function gateMember(target: unknown, member: string, gate: Gate): void {
  if (typeof target !== "object" && typeof target !== "function") return;
  if (target == null) return;
  const descriptor = Object.getOwnPropertyDescriptor(target, member);
  const value: unknown = descriptor?.value;
  if (typeof value !== "function") return;
  Object.defineProperty(target, member, {
    ...descriptor,
    value: gated(value as Method, gate),
  });
}

export function gatePrerender(scope: object): void {
  if (!isPrerendering()) return;
  for (const [name, member, gate] of GATES) {
    const owner: unknown = Reflect.get(scope, name);
    if (typeof owner !== "function") continue;
    gateMember(owner, member, gate);
    gateMember(Reflect.get(owner, "prototype"), member, gate);
  }
}
