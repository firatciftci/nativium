import type { DialogHooks, Point } from "#renderer";
import {
  activeElement,
  autofocusDelegate,
  composedParentElement,
  dialogFocusTarget,
  elementInScope,
  ElementSet,
  flatParentElement,
  focusTo,
  interfaces,
  isComposedInclusiveAncestor,
  isConnectedNode,
  isFlatInclusiveAncestor,
  isShadowIncluding,
  setDialogHooks,
  setTopLayer,
  slots,
  SNElement,
} from "#renderer";
import {
  CommandEvent,
  dispatch,
  DOMException,
  Event,
  ToggleEvent,
  trust,
} from "#web/events";
import type { Watcher } from "./close-watchers.ts";
import {
  CloseWatcher,
  destroy,
  didProcessCloseWatchers,
  didRequestClose as didRequestWatcherClose,
  establish,
  hasCloseWatcher,
} from "./close-watchers.ts";

type ToggleState = "open" | "closed";
type PopoverState = "auto" | "manual" | "hint";

const layer = new ElementSet();
const modals = new WeakSet<SNElement>();
const popovers = new WeakMap<SNElement, PopoverState>();
const fullscreens = new WeakSet<SNElement>();
const watchers = new ElementSet();
const elementWatchers = new WeakMap<SNElement, Watcher>();
const requestResults = new WeakMap<SNElement, string | null>();
const previous = new WeakMap<SNElement, SNElement | null>();
const shown = new ElementSet();
const arriving = new ElementSet();
const returnValues = new WeakMap<SNElement, string>();
const invokers = new WeakMap<SNElement, SNElement | null>();
const POPOVER_COMMANDS = new Set([
  "toggle-popover",
  "show-popover",
  "hide-popover",
]);
const toggles = new Map<
  number,
  { oldState: ToggleState; newState: ToggleState }
>();
const POPOVER_VALUES = new Set<string>(["auto", "manual", "hint"]);
const CLOSED_BY = new Set<string>(["any", "closerequest", "none"]);
const TARGET_ACTIONS = new Set<string>(["toggle", "show", "hide"]);
const COMMANDS = new Set<string>([
  "toggle-popover",
  "show-popover",
  "hide-popover",
  "close",
  "request-close",
  "show-modal",
]);

function trusted(event: Event): Event {
  trust(event);
  return event;
}

function popoverOf(element: SNElement): PopoverState | null {
  return popoverState(slots(element).attributes.get("popover"));
}

function popoverState(value: string | null | undefined): PopoverState | null {
  if (value == null) return null;
  const lower = value.toLowerCase();
  if (lower === "") return "auto";
  return POPOVER_VALUES.has(lower) ? (lower as PopoverState) : "manual";
}

function publish(): void {
  setTopLayer(
    [...layer].map((element) => ({
      element,
      isModal: modals.has(element),
      isPopover: popovers.has(element),
      isFullscreen: fullscreens.has(element),
      anchor: invokers.get(element) ?? null,
    })),
  );
}

export const fullscreenHooks = {
  removed: (_element: SNElement): void => {},
  didRequestClose: (): boolean => false,
  isActive: (): boolean => false,
};

export function isPopoverShowing(element: SNElement): boolean {
  return popovers.has(element);
}

export function enterTopLayer(element: SNElement): void {
  hideAutoPopoversUntil(topmostPopoverFor(element));
  fullscreens.add(element);
  addToLayer(element);
  publish();
}

export function leaveTopLayer(element: SNElement): void {
  fullscreens.delete(element);
  if (!modals.has(element) && !popovers.has(element)) layer.delete(element);
  publish();
}

function didAllowToggle(
  element: SNElement,
  oldState: ToggleState,
  newState: ToggleState,
): boolean {
  const event = trusted(
    new ToggleEvent("beforetoggle", {
      oldState,
      newState,
      cancelable: newState === "open",
    }),
  );
  dispatch(element, event);
  return !event.defaultPrevented;
}

function queueToggle(
  element: SNElement,
  oldState: ToggleState,
  newState: ToggleState,
): void {
  const pending = toggles.get(slots(element).nodeId);
  if (pending != null) {
    pending.newState = newState;
    return;
  }
  toggles.set(slots(element).nodeId, { oldState, newState });
  setTimeout(() => {
    const state = toggles.get(slots(element).nodeId);
    toggles.delete(slots(element).nodeId);
    if (state == null) return;
    dispatch(element, trusted(new ToggleEvent("toggle", state)));
  }, 0);
}

function addWatcher(element: SNElement): void {
  removeWatcher(element);
  watchers.add(element);
  elementWatchers.set(
    element,
    establish(
      popovers.has(element)
        ? {
            cancel: () => true,
            close: () => {
              hidePopover(element, true, true);
            },
          }
        : {
            cancel: (canPreventClose) => {
              const event = trusted(
                new Event("cancel", { cancelable: canPreventClose }),
              );
              dispatch(element, event);
              return !event.defaultPrevented;
            },
            close: () => {
              const result = requestResults.get(element) ?? null;
              requestResults.delete(element);
              close(element, result);
            },
            isEnabled: () => closedBy(element) !== "none",
          },
    ),
  );
}

function watchOpenDialog(dialog: SNElement): void {
  if (!isDialog(dialog) || !slots(dialog).attributes.has("open")) return;
  if (!isConnectedNode(dialog)) arriving.add(dialog);
  else if (closedBy(dialog) !== "none") addWatcher(dialog);
}

function removeWatcher(element: SNElement): void {
  watchers.delete(element);
  const watcher = elementWatchers.get(element);
  elementWatchers.delete(element);
  if (watcher != null) destroy(watcher);
}

function addToLayer(element: SNElement): void {
  layer.delete(element);
  layer.add(element);
}

function rankOf(element: SNElement | null): number {
  return element == null ? -1 : [...layer].indexOf(element);
}

function rememberFocus(element: SNElement): void {
  previous.set(element, activeElement());
  shown.add(element);
}

function forgetFocus(element: SNElement): void {
  previous.delete(element);
  shown.delete(element);
}

function restoreFocus(element: SNElement): void {
  const target = previous.get(element) ?? null;
  forgetFocus(element);
  if (target != null && isConnectedNode(target)) focusTo(target);
}

function dialogFocusingSteps(dialog: SNElement): void {
  focusTo(dialogFocusTarget(dialog) ?? dialog);
}

function invalidState(
  method: string,
  owner: string,
  message: string,
): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on '${owner}': ${message}`,
    "InvalidStateError",
  );
}

function isDialog(element: SNElement): boolean {
  return slots(element).tag === "dialog";
}

function blocker(): SNElement | null {
  pruneDisconnected();
  return [...layer].findLast((element) => modals.has(element)) ?? null;
}

function isBlocked(element: SNElement): boolean {
  const modal = blocker();
  return modal != null && !isFlatInclusiveAncestor(modal, element);
}

function show(dialog: SNElement): void {
  if (slots(dialog).attributes.has("open") && !modals.has(dialog)) return;
  if (slots(dialog).attributes.has("open"))
    throw invalidState(
      "show",
      "HTMLDialogElement",
      "The dialog is already open as a modal dialog, and therefore cannot be opened as a non-modal dialog.",
    );
  if (
    !didAllowToggle(dialog, "closed", "open") ||
    slots(dialog).attributes.has("open")
  )
    return;
  queueToggle(dialog, "closed", "open");
  dialog.setAttribute("open", "");
  rememberFocus(dialog);
  hideAutoPopoversUntil(null);
  dialogFocusingSteps(dialog);
}

function showModal(dialog: SNElement): void {
  if (slots(dialog).attributes.has("open") && modals.has(dialog)) return;
  if (slots(dialog).attributes.has("open"))
    throw invalidState(
      "showModal",
      "HTMLDialogElement",
      "The dialog is already open as a non-modal dialog, and therefore cannot be opened as a modal dialog.",
    );
  if (popovers.has(dialog))
    throw invalidState(
      "showModal",
      "HTMLDialogElement",
      "The dialog is already open as a Popover, and therefore cannot be opened as a modal dialog.",
    );
  if (!isConnectedNode(dialog))
    throw invalidState(
      "showModal",
      "HTMLDialogElement",
      "The element is not in a Document.",
    );
  if (
    !didAllowToggle(dialog, "closed", "open") ||
    slots(dialog).attributes.has("open") ||
    !isConnectedNode(dialog) ||
    popovers.has(dialog)
  )
    return;
  queueToggle(dialog, "closed", "open");
  dialog.setAttribute("open", "");
  modals.add(dialog);
  addToLayer(dialog);
  rememberFocus(dialog);
  addWatcher(dialog);
  hideAutoPopoversUntil(null);
  publish();
  dialogFocusingSteps(dialog);
}

function close(dialog: SNElement, result: string | null): void {
  if (!slots(dialog).attributes.has("open")) return;
  didAllowToggle(dialog, "open", "closed");
  if (!slots(dialog).attributes.has("open")) return;
  queueToggle(dialog, "open", "closed");
  dialog.removeAttribute("open");
  const wasModal = modals.delete(dialog);
  if (wasModal) layer.delete(dialog);
  if (result != null) returnValues.set(dialog, result);
  if (wasModal) publish();
  restoreFocus(dialog);
  setTimeout(() => {
    dispatch(dialog, trusted(new Event("close")));
  }, 0);
}

function requestClose(dialog: SNElement, result: string | null): void {
  if (!slots(dialog).attributes.has("open")) return;
  const watcher = elementWatchers.get(dialog);
  if (watcher != null) {
    requestResults.set(dialog, result);
    didRequestWatcherClose(watcher, false);
    return;
  }
  const cancel = trusted(new Event("cancel", { cancelable: true }));
  dispatch(dialog, cancel);
  if (cancel.defaultPrevented) return;
  close(dialog, result);
}

function closedBy(dialog: SNElement): string {
  const value = slots(dialog).attributes.get("closedby")?.toLowerCase();
  if (value != null && CLOSED_BY.has(value)) return value;
  return modals.has(dialog) ? "closerequest" : "none";
}

function canChangePopover(
  element: SNElement,
  method: string,
  isShowing: boolean,
): boolean {
  if (popoverOf(element) == null)
    throw new DOMException(
      `Failed to execute '${method}' on 'HTMLElement': Not supported on elements that are not popovers.${method === "hidePopover" ? ' This might have been the result of the "beforetoggle" event handler changing the state of this popover.' : ""}`,
      "NotSupportedError",
    );
  if (popovers.has(element) !== isShowing) return false;
  if (!isConnectedNode(element))
    throw invalidState(
      method,
      "HTMLElement",
      "Invalid on disconnected popover elements.",
    );
  if (!isShowing && modals.has(element))
    throw invalidState(
      method,
      "HTMLElement",
      "The dialog is already open as a dialog, and therefore cannot be opened as a popover.",
    );
  return true;
}

function isAutoShowing(element: SNElement): boolean {
  return popovers.has(element) && popovers.get(element) !== "manual";
}

function popoverAncestor(
  element: SNElement,
  invoker: SNElement | null,
): SNElement | null {
  const candidates: Array<SNElement> = [];
  for (const start of [flatParentElement(element), invoker]) {
    for (
      let current: SNElement | null = start;
      current != null;
      current = flatParentElement(current)
    )
      if (isAutoShowing(current)) {
        candidates.push(current);
        break;
      }
  }
  let found: SNElement | null = null;
  for (const candidate of candidates)
    if (found == null || rankOf(candidate) > rankOf(found)) found = candidate;
  return found;
}

function autoPopovers(): Array<SNElement> {
  return [...layer].filter((element) => isAutoShowing(element));
}

function hideAutoPopoversUntil(endpoint: SNElement | null): void {
  const open = autoPopovers();
  const keep = endpoint == null ? -1 : open.indexOf(endpoint);
  const closing = open.slice(keep + 1).toReversed();
  for (const element of closing) hidePopover(element, true, true);
}

function showPopover(
  element: SNElement,
  invoker: SNElement | null,
  method = "showPopover",
): void {
  if (
    !canChangePopover(element, method, false) ||
    !didAllowToggle(element, "closed", "open") ||
    popovers.has(element) ||
    !isConnectedNode(element)
  )
    return;
  const state = popoverOf(element);
  if (state == null) return;
  if (state !== "manual")
    hideAutoPopoversUntil(popoverAncestor(element, invoker));
  if (popovers.has(element) || popoverOf(element) !== state) return;
  invokers.set(element, invoker);
  popovers.set(element, state);
  addToLayer(element);
  if (state !== "manual") addWatcher(element);
  rememberFocus(element);
  publish();
  const target = slots(element).attributes.has("autofocus")
    ? element
    : autofocusDelegate(element);
  if (target != null) focusTo(target);
  queueToggle(element, "closed", "open");
}

function hidePopover(
  element: SNElement,
  isFocusRestored: boolean,
  isEventFired: boolean,
): void {
  if (!popovers.has(element)) return;
  if (isAutoShowing(element)) hideAutoPopoversUntil(element);
  if (isEventFired) didAllowToggle(element, "open", "closed");
  if (!popovers.has(element)) return;
  popovers.delete(element);
  invokers.delete(element);
  layer.delete(element);
  removeWatcher(element);
  publish();
  if (isEventFired) queueToggle(element, "open", "closed");
  const focused = activeElement();
  if (isFocusRestored && isComposedInclusiveAncestor(element, focused))
    restoreFocus(element);
  else forgetFocus(element);
}

function optionOf(options: unknown, name: string): unknown {
  return options != null && typeof options === "object"
    ? Reflect.get(options, name)
    : undefined;
}

function sourceOf(options: unknown): SNElement | null {
  const source = optionOf(options, "source");
  return source instanceof SNElement ? source : null;
}

function togglePopover(element: SNElement, options: unknown): void {
  const force =
    typeof options === "boolean" ? options : optionOf(options, "force");
  if (force !== true && popovers.has(element)) hidePopoverChecked(element);
  else if (force !== false && !popovers.has(element))
    showPopover(element, sourceOf(options), "togglePopover");
  else canChangePopover(element, "togglePopover", popovers.has(element));
}

function hidePopoverChecked(element: SNElement): void {
  if (!canChangePopover(element, "hidePopover", true)) return;
  hidePopover(element, true, true);
}

function targetOf(button: SNElement): SNElement | null {
  const id = slots(button).attributes.get("popovertarget");
  if (id == null || id === "") return null;
  const found = elementInScope(button, id);
  return found != null && popoverOf(found) != null ? found : null;
}

function targetAction(button: SNElement): string {
  const value = slots(button)
    .attributes.get("popovertargetaction")
    ?.toLowerCase();
  return value != null && TARGET_ACTIONS.has(value) ? value : "toggle";
}

function isPopoverInvoker(element: SNElement): boolean {
  if (slots(element).tag === "button") return true;
  return (
    slots(element).tag === "input" &&
    ["button", "submit", "reset", "image"].includes(element.type)
  );
}

function commandOf(button: SNElement): string | null {
  const value = slots(button).attributes.get("command") ?? "";
  if (value.startsWith("--")) return value;
  const lower = value.toLowerCase();
  return COMMANDS.has(lower) ? lower : null;
}

function isValidCommand(target: SNElement, command: string): boolean {
  if (command.startsWith("--")) return true;
  if (command.endsWith("-popover")) return popoverOf(target) != null;
  return isDialog(target);
}

function runCommand(button: SNElement, target: SNElement): void {
  const command = commandOf(button);
  if (command == null || !isValidCommand(target, command)) return;
  const event = trusted(
    new CommandEvent("command", {
      cancelable: true,
      composed: true,
      command,
      source: button,
    }),
  );
  dispatch(target, event);
  if (
    event.defaultPrevented ||
    !isConnectedNode(target) ||
    command.startsWith("--")
  )
    return;
  const isOpen = slots(target).attributes.has("open");
  const value = button.value;
  if (command === "toggle-popover") togglePopover(target, { source: button });
  else if (command === "show-popover" && !popovers.has(target))
    showPopover(target, button);
  else if (command === "hide-popover" && popovers.has(target))
    hidePopover(target, true, true);
  else if (command === "show-modal" && !isOpen && !popovers.has(target))
    showModal(target);
  else if (command === "close" && isOpen) close(target, value);
  else if (command === "request-close" && isOpen) requestClose(target, value);
}

function didRunCommand(button: SNElement): boolean {
  const { attributes, tag } = slots(button);
  if (tag !== "button" || !attributes.has("commandfor")) return false;
  const type = attributes.get("type")?.toLowerCase() ?? "";
  if (button.form != null && !["submit", "reset", "button"].includes(type))
    return true;
  const target = elementInScope(button, attributes.get("commandfor") ?? "");
  if (target == null) return false;
  runCommand(button, target);
  return true;
}

function didInvoke(button: SNElement): boolean {
  if (!isPopoverInvoker(button) || button.disabled) return false;
  if (
    button.form != null &&
    slots(button).tag === "button" &&
    button.type === "submit"
  )
    return false;
  if (
    button.form != null &&
    button.type === "reset" &&
    slots(button).attributes.has("commandfor")
  )
    return false;
  if (didRunCommand(button)) return true;
  const target = targetOf(button);
  if (target == null) return false;
  const action = targetAction(button);
  if (action !== "show" && popovers.has(target))
    hidePopover(target, true, true);
  else if (action !== "hide" && !popovers.has(target))
    showPopover(target, button);
  return true;
}

function didRequestClose(): boolean {
  pruneDisconnected();
  return fullscreenHooks.didRequestClose() || didProcessCloseWatchers();
}

function canRequestClose(): boolean {
  return fullscreenHooks.isActive() || hasCloseWatcher();
}

const light: { target: SNElement | null; dialog: SNElement | null } = {
  target: null,
  dialog: null,
};

function clickedDialog(target: SNElement, point: Point): SNElement | null {
  if (modals.has(target)) {
    const rect = target.getBoundingClientRect();
    if (
      point.x < rect.left ||
      point.x > rect.right ||
      point.y < rect.top ||
      point.y > rect.bottom
    )
      return null;
  }
  for (
    let current: SNElement | null = target;
    current != null;
    current = flatParentElement(current)
  )
    if (isDialog(current) && slots(current).attributes.has("open"))
      return current;
  return null;
}

function topmostPopoverFor(target: SNElement | null): SNElement | null {
  let found: SNElement | null = null;
  for (
    let current = target;
    current != null;
    current = flatParentElement(current)
  )
    if (isAutoShowing(current)) {
      found = current;
      break;
    }
  const invoked = invokedPopoverFor(target);
  return invoked != null && (found == null || rankOf(invoked) > rankOf(found))
    ? invoked
    : found;
}

function invokedPopoverFor(target: SNElement | null): SNElement | null {
  for (
    let current = target;
    current != null;
    current = flatParentElement(current)
  ) {
    const popover = invokedPopover(current);
    if (popover != null && isAutoShowing(popover)) return popover;
  }
  return null;
}

function invokedPopover(element: SNElement): SNElement | null {
  const { attributes, tag } = slots(element);
  if (tag !== "button" && tag !== "input") return null;
  const declared = targetOf(element);
  if (declared != null || tag !== "button" || !attributes.has("commandfor"))
    return declared;
  const command = commandOf(element);
  return command != null && POPOVER_COMMANDS.has(command)
    ? elementInScope(element, attributes.get("commandfor") ?? "")
    : null;
}

function lightDismissDialogs(dialog: SNElement | null): void {
  const top = [...layer].at(-1) ?? [...watchers].at(-1);
  if (
    top != null &&
    top !== dialog &&
    isDialog(top) &&
    slots(top).attributes.has("open") &&
    closedBy(top) === "any"
  )
    requestClose(top, null);
}

function prune(isGone: (element: SNElement) => boolean): void {
  if (layer.size + watchers.size + shown.size === 0) return;
  let isChanged = false;
  const open = new Set([...layer, ...watchers, ...shown]);
  for (const element of open) {
    if (!isGone(element)) continue;
    if (fullscreens.has(element)) fullscreenHooks.removed(element);
    if (popovers.has(element)) hidePopover(element, false, false);
    if (modals.delete(element)) isChanged = true;
    layer.delete(element);
    removeWatcher(element);
    forgetFocus(element);
    watchOpenDialog(element);
  }
  if (isChanged) publish();
}

function pruneDisconnected(): void {
  prune((element) => !isConnectedNode(element));
}

const hooks: DialogHooks = {
  isBlocked,
  didInvoke,
  didRequestClose,
  canRequestClose,
  pointerDown: (target, point) => {
    light.target = target;
    light.dialog = clickedDialog(target, point);
  },
  pointerUp: (target, point) => {
    const down = light.target;
    light.target = null;
    if (down == null) return;
    const dialog = clickedDialog(target, point);
    if (
      autoPopovers().length > 0 &&
      topmostPopoverFor(down) === topmostPopoverFor(target)
    )
      hideAutoPopoversUntil(topmostPopoverFor(target));
    if (dialog === light.dialog) lightDismissDialogs(dialog);
  },
  submitDialog: (form, submitter) => {
    let dialog: SNElement | null = form;
    while (dialog != null && !isDialog(dialog))
      dialog = composedParentElement(dialog);
    if (dialog == null) return;
    close(dialog, slots(submitter)?.attributes.get("value") ?? null);
  },
  inserted: () => {
    if (arriving.size === 0) return;
    for (const dialog of arriving) {
      if (!isConnectedNode(dialog)) continue;
      arriving.delete(dialog);
      watchOpenDialog(dialog);
    }
  },
  removed: (node) => {
    prune((element) => isShadowIncluding(node, element));
  },
  attributeChanged: (element, name, old, value) => {
    if (
      name === "popover" &&
      popovers.has(element) &&
      popoverState(old) !== popoverState(value)
    )
      hidePopover(element, true, true);
    if (
      name !== "open" ||
      !isDialog(element) ||
      (old == null) === (value == null)
    )
      return;
    if (value == null) removeWatcher(element);
    else watchOpenDialog(element);
  },
  retarget: (target) => {
    if (!isBlocked(target)) return target;
    return blocker() ?? target;
  },
};

function element(self: unknown): SNElement {
  if (!(self instanceof SNElement)) throw new TypeError("Illegal invocation");
  return self;
}

function optionalString(value: unknown): string | null {
  return value === undefined ? null : String(value);
}

class DialogMembers {
  show(): void {
    show(element(this));
  }

  showModal(): void {
    showModal(element(this));
  }

  close(result?: unknown): void {
    close(element(this), optionalString(result));
  }

  requestClose(result?: unknown): void {
    requestClose(element(this), optionalString(result));
  }

  showPopover(options?: unknown): void {
    showPopover(element(this), sourceOf(options));
  }

  hidePopover(): void {
    hidePopoverChecked(element(this));
  }

  togglePopover(options?: unknown): boolean {
    const target = element(this);
    togglePopover(target, options);
    return popovers.has(target);
  }

  get returnValue(): string {
    return returnValues.get(element(this)) ?? "";
  }

  set returnValue(value: unknown) {
    returnValues.set(element(this), String(value));
  }

  get closedBy(): string {
    return closedBy(element(this));
  }

  set closedBy(value: unknown) {
    element(this).setAttribute("closedby", String(value));
  }

  get popover(): PopoverState | null {
    return popoverOf(element(this));
  }

  set popover(value: unknown) {
    const target = element(this);
    if (value == null) target.removeAttribute("popover");
    else target.setAttribute("popover", String(value));
  }

  get popoverTargetElement(): SNElement | null {
    const button = element(this);
    return isPopoverInvoker(button) ? targetOf(button) : null;
  }

  set popoverTargetElement(value: unknown) {
    const button = element(this);
    if (value instanceof SNElement && value.id !== "")
      button.setAttribute("popovertarget", value.id);
    else button.removeAttribute("popovertarget");
  }

  get popoverTargetAction(): string {
    return targetAction(element(this));
  }

  set popoverTargetAction(value: unknown) {
    element(this).setAttribute("popovertargetaction", String(value));
  }
}

export function installDialogs(): Record<string, unknown> {
  setDialogHooks(hooks);
  const members: PropertyDescriptorMap = {};
  const own = Object.getOwnPropertyDescriptors(DialogMembers.prototype);
  for (const [name, descriptor] of Object.entries(own))
    if (name !== "constructor") members[name] = descriptor;
  interfaces.define(members);
  return { CloseWatcher, CommandEvent, ToggleEvent };
}
