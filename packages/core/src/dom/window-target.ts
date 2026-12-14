import type { Event } from "#web/events";
import {
  dispatch,
  EVENT_OWNER,
  EventTarget,
  handlerTarget,
  hasListeners,
  LISTENER_CHANGED,
  trust,
} from "#web/events";
import { rejectionTracker } from "#web/rejections";

const watchers = new Map<string, (hasListeners: boolean) => void>();

class WindowTarget extends EventTarget {
  override [EVENT_OWNER](): object {
    return globalThis;
  }

  override [LISTENER_CHANGED](type: string): void {
    watchers.get(type)?.(hasListeners(this, type));
  }
}

export const windowTarget = new WindowTarget();
handlerTarget(globalThis, windowTarget);

export function fireOnWindow(event: Event): void {
  trust(event);
  dispatch(windowTarget, event);
}

export function watchWindowListeners(
  type: string,
  watcher: (hasListeners: boolean) => void,
): void {
  watchers.set(type, watcher);
}

export const trackRejection = rejectionTracker(fireOnWindow);
