import type { Host } from "./host.ts";
import type { NativeDetail, NativeListener } from "./native-types.ts";
import { flushFrameworks } from "./hooks.ts";
import { flush, nativeHost, slots, SNElement } from "./renderer.ts";

export function nodeIdOf(element: object | null): number | null {
  return element instanceof SNElement ? slots(element).nodeId : null;
}

export const VIEW_ATTRIBUTE = "data-nativium-view";
export const SURFACE_ATTRIBUTE = "data-nativium-surface";

const listeners = new Map<number, NativeListener>();
const views = new Map<number, NativeView>();
const connected = new WeakSet<Host>();
const handles = { next: 0 };

function settle(): void {
  flushFrameworks();
  flush();
}

function connect(): Host | null {
  const host = nativeHost();
  if (host?.native == null) return null;
  if (!connected.has(host)) {
    connected.add(host);
    host.nativeEvent = (handle, type, detail) => {
      const listener = listeners.get(handle);
      if (listener == null) return "";
      const result = listener(
        type,
        detail === "" ? {} : (JSON.parse(detail) as NativeDetail),
      );
      settle();
      return result == null ? "" : JSON.stringify(result);
    };
  }
  return host;
}

function nextHandle(): number {
  handles.next += 1;
  return handles.next;
}

export function nativeViews(): Array<NativeView> {
  return [...views.values()];
}

export class NativeView {
  private isDestroyed = false;
  readonly handle: number;
  readonly name: string;
  readonly created: unknown;
  props: NativeDetail;

  constructor(name: string, props: NativeDetail, listener: NativeListener) {
    this.handle = nextHandle();
    this.name = name;
    this.props = props;
    listeners.set(this.handle, listener);
    views.set(this.handle, this);
    this.created = this.call("create", props);
  }

  call(method: string, props: NativeDetail = {}): unknown {
    if (this.isDestroyed) return null;
    const result =
      connect()?.native?.(
        this.handle,
        this.name,
        method,
        JSON.stringify(props),
      ) ?? "";
    return result === "" ? null : (JSON.parse(result) as unknown);
  }

  update(props: NativeDetail): unknown {
    this.props = { ...this.props, ...props };
    return this.call("update", props);
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.call("destroy");
    this.isDestroyed = true;
    listeners.delete(this.handle);
    views.delete(this.handle);
  }
}

export type { MenuEntry, NativeDetail } from "./native-types.ts";
