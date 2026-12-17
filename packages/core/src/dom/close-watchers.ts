import { scheduleFlush } from "#renderer";
import {
  AbortSignal,
  activationHooks,
  consumeHistoryActivation,
  Event,
  EventTarget,
  hasHistoryActivation,
  onAbort,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";

export type Watcher = {
  cancel: (canPreventClose: boolean) => boolean;
  close: () => void;
  isEnabled: () => boolean;
  isRunningCancel: boolean;
};

const manager = {
  groups: [] as Array<Array<Watcher>>,
  allowed: 1,
  isNextAllowed: true,
};

activationHooks.reset = () => {
  manager.groups = [];
  manager.allowed = 1;
  manager.isNextAllowed = true;
};

activationHooks.activate = () => {
  if (!manager.isNextAllowed) return;
  manager.allowed += 1;
  manager.isNextAllowed = false;
};

function isActive(watcher: Watcher): boolean {
  return manager.groups.some((group) => group.includes(watcher));
}

export function establish(
  actions: Pick<Watcher, "cancel" | "close"> & { isEnabled?: () => boolean },
): Watcher {
  const watcher: Watcher = {
    ...actions,
    isEnabled: actions.isEnabled ?? (() => true),
    isRunningCancel: false,
  };
  const last = manager.groups.at(-1);
  if (last == null || manager.groups.length < manager.allowed)
    manager.groups.push([watcher]);
  else last.push(watcher);
  manager.isNextAllowed = true;
  scheduleFlush();
  return watcher;
}

export function destroy(watcher: Watcher): void {
  const group = manager.groups.find((candidate) => candidate.includes(watcher));
  if (group == null) return;
  group.splice(group.indexOf(watcher), 1);
  if (group.length === 0)
    manager.groups.splice(manager.groups.indexOf(group), 1);
  scheduleFlush();
}

export function closeWatcher(watcher: Watcher): void {
  if (!isActive(watcher)) return;
  destroy(watcher);
  watcher.close();
}

export function didRequestClose(
  watcher: Watcher,
  isHistoryRequired: boolean,
): boolean {
  if (!isActive(watcher) || watcher.isRunningCancel) return true;
  const canPreventClose =
    !isHistoryRequired ||
    (manager.groups.length < manager.allowed && hasHistoryActivation());
  watcher.isRunningCancel = true;
  let shouldContinue = true;
  try {
    shouldContinue = watcher.cancel(canPreventClose);
  } finally {
    watcher.isRunningCancel = false;
  }
  if (!shouldContinue) {
    consumeHistoryActivation();
    return false;
  }
  closeWatcher(watcher);
  return true;
}

export function hasCloseWatcher(): boolean {
  return manager.groups.at(-1)?.some((watcher) => watcher.isEnabled()) ?? false;
}

export function didProcessCloseWatchers(): boolean {
  let isProcessed = false;
  const group = manager.groups.at(-1);
  if (group != null)
    for (const watcher of group.toReversed()) {
      if (!watcher.isEnabled()) continue;
      isProcessed = true;
      if (!didRequestClose(watcher, true)) break;
    }
  if (manager.allowed > 1) manager.allowed -= 1;
  return isProcessed;
}

function isNotCanceled(
  target: EventTarget,
  type: string,
  isCancelable: boolean,
): boolean {
  const event = new Event(type, { cancelable: isCancelable });
  trust(event);
  return target.dispatchEvent(event);
}

const watchers = new WeakMap<CloseWatcher, Watcher>();

function watcherOf(self: CloseWatcher): Watcher {
  const watcher = watchers.get(self);
  if (watcher == null) throw new TypeError("Illegal invocation");
  return watcher;
}

export class CloseWatcher extends EventTarget {
  declare oncancel: ((event: Event) => void) | null;
  declare onclose: ((event: Event) => void) | null;

  constructor(options: { signal?: AbortSignal | null } = {}) {
    super();
    const { signal } = options;
    if (signal != null && !(signal instanceof AbortSignal))
      throw new TypeError(
        "Failed to construct 'CloseWatcher': Failed to read the 'signal' property from 'CloseWatcherOptions': Failed to convert value to 'AbortSignal'.",
      );
    const watcher = establish({
      cancel: (canPreventClose) =>
        isNotCanceled(this, "cancel", canPreventClose),
      close: () => {
        isNotCanceled(this, "close", false);
      },
    });
    watchers.set(this, watcher);
    if (signal == null) return;
    if (signal.aborted) destroy(watcher);
    else
      onAbort(signal, () => {
        destroy(watcher);
      });
  }

  requestClose(): void {
    didRequestClose(watcherOf(this), false);
  }

  close(): void {
    closeWatcher(watcherOf(this));
  }

  destroy(): void {
    destroy(watcherOf(this));
  }
}

withEventHandlers(CloseWatcher, ["cancel", "close"]);
idl(CloseWatcher);
