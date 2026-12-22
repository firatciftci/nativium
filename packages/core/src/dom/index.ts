import { connection } from "#connection";
import { flushFrameworks } from "#hooks";
import { host } from "#host";
import {
  activate,
  connect,
  didHostKey,
  didPerformAction,
  elementById,
  flush,
  hostEdit,
  hostFailed,
  hostFocused,
  hostHistory,
  hostInput,
  hostLoaded,
  hostScrolled,
  hostScrollEnded,
  hostSelected,
  shouldInsertKey,
  shownField,
} from "#renderer";
import { exposeInterfaces } from "#web/idl";
import {
  IntersectionObserver,
  IntersectionObserverEntry,
} from "#web/intersection";
import { trackRejections } from "#web/rejections";
import { trackRealmRejection } from "./window-target.ts";
import { installWindow } from "./window.ts";

export function settle(): void {
  flushFrameworks();
  flush();
}

const native = host();
connect(native);
connection.settle = settle;
native.dispatch = (id, type, x, y) => {
  const target = elementById(id);
  if (target == null) return false;
  const event = activate(
    target,
    type,
    x == null || y == null ? undefined : { x, y },
  );
  settle();
  return event != null && !event.defaultPrevented;
};
native.input = (id, value, start, end) => {
  hostInput(
    id,
    value,
    start == null || end == null || start < 0 ? null : [start, end],
  );
  settle();
  return elementById(id)?.value ?? value;
};
native.edit = (id, base, next, isFocused) => {
  hostEdit(id, base, next, isFocused);
  settle();
};
native.history = (id, kind, base, next) => {
  hostHistory(id, kind, base, next);
  settle();
};
native.selected = (id, anchor, focus, length) => {
  if (elementById(id)?.value.length !== length) return;
  hostSelected(id, anchor, focus);
  settle();
};
native.shownField = shownField;
native.key = (id, key) => {
  const isDefault = shouldInsertKey(id, key);
  settle();
  return isDefault;
};
native.action = (id, action, value) => {
  const isDone = didPerformAction(id, action, value);
  settle();
  return isDone;
};
native.hardwareKey = (code, key, isDown, modifiers, isRepeat) => {
  const isDone = didHostKey(code, key, isDown, modifiers, isRepeat);
  settle();
  return isDone;
};
native.focused = (id) => {
  hostFocused(id);
  settle();
};
native.scrolled = (id, x, y) => {
  hostScrolled(id, x, y);
  settle();
};
native.scrollEnded = (id) => {
  hostScrollEnded(id);
  settle();
};
native.loaded = (
  id,
  width,
  height,
  intrinsicWidth,
  intrinsicHeight,
  ratio,
  orientation,
) => {
  hostLoaded(
    id,
    width,
    height,
    ratio == null || ratio < 0
      ? undefined
      : [intrinsicWidth ?? -1, intrinsicHeight ?? -1, ratio],
    orientation,
  );
  settle();
};
native.failed = (id) => {
  hostFailed(id);
  settle();
};
installWindow();

trackRejections(trackRealmRejection);
Object.assign(globalThis, { IntersectionObserver, IntersectionObserverEntry });
exposeInterfaces();
