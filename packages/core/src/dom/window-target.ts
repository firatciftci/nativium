import type { Event } from "#web/events";
import type { Tracker } from "#web/rejections";
import {
  dispatch,
  EVENT_OWNER,
  EventTarget,
  handlerTarget,
  handlerTargetOf,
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

const realmTrackers = new WeakMap<object, Tracker>();

export const trackRealmRejection: Tracker = (
  promise,
  operation,
  reason,
  global,
) => {
  if (global == null || global === globalThis) {
    trackRejection(promise, operation, reason);
    return;
  }
  let tracker = realmTrackers.get(global);
  if (tracker == null) {
    const target = handlerTargetOf(global);
    if (target == null) return;
    tracker = rejectionTracker((event) => {
      trust(event);
      dispatch(target, event);
    });
    realmTrackers.set(global, tracker);
  }
  tracker(promise, operation, reason);
};
