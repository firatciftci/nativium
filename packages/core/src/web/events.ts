import { callbackRealms } from "./callback-realms.ts";
import { idl, illegal, newOperatorError, slotted } from "./idl.ts";

export function invokeOn(
  target: object,
  name: string,
  ...args: Array<unknown>
): unknown {
  return Reflect.apply(
    readOn(target, name) as (...values: Array<unknown>) => unknown,
    target,
    args,
  );
}

export function readOn(target: object, name: string): unknown {
  return Reflect.get(Reflect.getPrototypeOf(target) ?? target, name, target);
}

export const EVENT_PARENT = Symbol("eventParent");
export const EVENT_OWNER = Symbol("eventOwner");
export const LISTENER_CHANGED = Symbol("listenerChanged");

const CODES: Record<string, number> = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  SecurityError: 18,
  NetworkError: 19,
  AbortError: 20,
  URLMismatchError: 21,
  QuotaExceededError: 22,
  TimeoutError: 23,
  InvalidNodeTypeError: 24,
  DataCloneError: 25,
};

const LEGACY_CODES = {
  INDEX_SIZE_ERR: 1,
  DOMSTRING_SIZE_ERR: 2,
  HIERARCHY_REQUEST_ERR: 3,
  WRONG_DOCUMENT_ERR: 4,
  INVALID_CHARACTER_ERR: 5,
  NO_DATA_ALLOWED_ERR: 6,
  NO_MODIFICATION_ALLOWED_ERR: 7,
  NOT_FOUND_ERR: 8,
  NOT_SUPPORTED_ERR: 9,
  INUSE_ATTRIBUTE_ERR: 10,
  INVALID_STATE_ERR: 11,
  SYNTAX_ERR: 12,
  INVALID_MODIFICATION_ERR: 13,
  NAMESPACE_ERR: 14,
  INVALID_ACCESS_ERR: 15,
  VALIDATION_ERR: 16,
  TYPE_MISMATCH_ERR: 17,
  SECURITY_ERR: 18,
  NETWORK_ERR: 19,
  ABORT_ERR: 20,
  URL_MISMATCH_ERR: 21,
  QUOTA_EXCEEDED_ERR: 22,
  TIMEOUT_ERR: 23,
  INVALID_NODE_TYPE_ERR: 24,
  DATA_CLONE_ERR: 25,
};

const exceptions = slotted<{ message: string; name: string }>();

const captureStack = Reflect.get(Error, "captureStackTrace") as
  | ((target: object, constructor: unknown) => void)
  | undefined;

export class DOMException {
  declare readonly stack?: string;

  constructor(message: unknown = "", name: unknown = "Error") {
    exceptions.slots.set(this, {
      message: String(message),
      name: String(name),
    });
    captureStack?.(this, DOMException);
  }

  get code(): number {
    return CODES[exceptions.slot(this).name] ?? 0;
  }

  get name(): string {
    return exceptions.slot(this).name;
  }

  get message(): string {
    return exceptions.slot(this).message;
  }
}

Object.setPrototypeOf(DOMException.prototype, Error.prototype);
idl(DOMException, LEGACY_CODES);

const QUOTA = "Failed to construct 'QuotaExceededError': ";
const quotas = slotted<{ quota: number | null; requested: number | null }>();

function quotaOption(options: object, key: string): number | null {
  const value: unknown = Reflect.get(options, key);
  if (value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `${QUOTA}Failed to read the '${key}' property from 'QuotaExceededErrorOptions': The provided double value is non-finite.`,
    );
  return number;
}

export class QuotaExceededError extends DOMException {
  constructor(message: unknown = "", options?: unknown) {
    super(message, "QuotaExceededError");
    if (
      options != null &&
      typeof options !== "object" &&
      typeof options !== "function"
    )
      throw new TypeError(
        `${QUOTA}The provided value is not of type 'QuotaExceededErrorOptions'.`,
      );
    quotas.slots.set(this, {
      quota: options == null ? null : quotaOption(options, "quota"),
      requested: options == null ? null : quotaOption(options, "requested"),
    });
  }

  get quota(): number | null {
    return quotas.slot(this).quota;
  }

  get requested(): number | null {
    return quotas.slot(this).requested;
  }
}

export function ConstructedDOMException(
  this: object | undefined,
  message: unknown = "",
  name: unknown = "Error",
): void {
  if (this === undefined) throw newOperatorError("DOMException");
  exceptions.slots.set(this, { message: String(message), name: String(name) });
}

Object.defineProperties(ConstructedDOMException, {
  name: { value: "DOMException" },
  length: { value: 0 },
  prototype: { value: DOMException.prototype, writable: false },
});
for (const [key, value] of Object.entries(LEGACY_CODES))
  Object.defineProperty(ConstructedDOMException, key, {
    value,
    enumerable: true,
  });
Object.defineProperty(DOMException.prototype, "constructor", {
  value: ConstructedDOMException,
  writable: true,
  configurable: true,
});
Object.setPrototypeOf(QuotaExceededError, ConstructedDOMException);
idl(QuotaExceededError);

export type EventInit = {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
};

const NONE = 0;
const CAPTURING_PHASE = 1;
const AT_TARGET = 2;
const BUBBLING_PHASE = 3;

export type Shadows = {
  retarget: (target: EventTarget, against: EventTarget) => EventTarget;
  isInScope: (target: EventTarget, parent: EventTarget) => boolean;
  isHidden: (target: EventTarget, from: EventTarget) => boolean;
};

const shadows: { current: Shadows | null } = { current: null };

export function setShadows(next: Shadows): void {
  shadows.current = next;
}

type EventSlot = {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  timeStamp: number;
  isTrusted: boolean;
  target: object | null;
  owner: object | null;
  related: object | null;
  phase: number;
  isCanceled: boolean;
  isStopped: boolean;
  isImmediateStopped: boolean;
  isDispatching: boolean;
  isInitialized: boolean;
  isPassive: boolean;
  dispatchTarget: EventTarget | null;
  path: Array<EventTarget>;
  current: EventTarget | null;
};

const { slots: eventSlots, slot: eventSlot } = slotted<EventSlot>();

export { eventSlot };

export function trust(event: Event, isTrusted = true): void {
  eventSlot(event).isTrusted = isTrusted;
}

function isTrusted(this: Event): boolean {
  return eventSlot(this).isTrusted;
}

Object.defineProperty(isTrusted, "name", { value: "get isTrusted" });
const TRUSTED = { get: isTrusted, enumerable: true, configurable: false };

export function missingArguments(
  owner: string,
  required: number,
  present: number,
  method = "",
): TypeError {
  const action =
    method === ""
      ? `construct '${owner}'`
      : `execute '${method}' on '${owner}'`;
  return new TypeError(
    `Failed to ${action}: ${required} argument${required === 1 ? "" : "s"} required, but only ${present} present.`,
  );
}

export function int32(value: unknown): number {
  return Int32Array.of(Number(value))[0] ?? 0;
}

export function domString(value: unknown, fallback = ""): string {
  const { text = fallback } = { text: value };
  return String(text);
}

export function interfaceOf(target: unknown): string {
  for (
    let type: unknown = target;
    type != null;
    type = Reflect.getPrototypeOf(type)
  ) {
    const prototype: unknown = Reflect.get(type, "prototype");
    if (
      typeof prototype === "object" &&
      prototype != null &&
      Object.hasOwn(prototype, Symbol.toStringTag)
    )
      return String(Reflect.get(prototype, Symbol.toStringTag));
  }
  return "Event";
}

export function finiteDouble(
  value: unknown,
  failure: () => string,
  kind = "double",
): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `${failure()}The provided ${kind} value is non-finite.`,
    );
  return number;
}

function member(
  target: unknown,
  dictionary: string,
): (value: unknown, key: string, kind?: string) => number {
  return (value, key, kind) =>
    finiteDouble(
      value,
      () =>
        `Failed to construct '${interfaceOf(target)}': Failed to read the '${key}' property from '${dictionary}': `,
      kind,
    );
}

export function nullableString(value: unknown): string | null {
  return value == null ? null : String(value);
}

export class Event {
  declare static readonly NONE: number;
  declare static readonly CAPTURING_PHASE: number;
  declare static readonly AT_TARGET: number;
  declare static readonly BUBBLING_PHASE: number;
  declare readonly NONE: number;
  declare readonly CAPTURING_PHASE: number;
  declare readonly AT_TARGET: number;
  declare readonly BUBBLING_PHASE: number;
  declare readonly isTrusted: boolean;

  constructor(type: string, init: EventInit = {}) {
    if (arguments.length === 0) throw missingArguments("Event", 1, 0);
    eventSlots.set(this, {
      type,
      bubbles: init.bubbles ?? false,
      cancelable: init.cancelable ?? false,
      composed: init.composed ?? false,
      timeStamp: performance.now(),
      isTrusted: false,
      target: null,
      owner: null,
      related: null,
      phase: NONE,
      isCanceled: false,
      isStopped: false,
      isImmediateStopped: false,
      isDispatching: false,
      isInitialized: true,
      isPassive: false,
      dispatchTarget: null,
      path: [],
      current: null,
    });
    Object.defineProperty(this, "isTrusted", TRUSTED);
  }

  get type(): string {
    return eventSlot(this).type;
  }

  get target(): object | null {
    return eventSlot(this).target;
  }

  get currentTarget(): object | null {
    return eventSlot(this).owner;
  }

  get eventPhase(): number {
    return eventSlot(this).phase;
  }

  get bubbles(): boolean {
    return eventSlot(this).bubbles;
  }

  get cancelable(): boolean {
    return eventSlot(this).cancelable;
  }

  get defaultPrevented(): boolean {
    return eventSlot(this).isCanceled;
  }

  get composed(): boolean {
    return eventSlot(this).composed;
  }

  get timeStamp(): number {
    return eventSlot(this).timeStamp;
  }

  get srcElement(): object | null {
    return eventSlot(this).target;
  }

  get returnValue(): boolean {
    return !eventSlot(this).isCanceled;
  }

  set returnValue(value: boolean) {
    if (!value) this.preventDefault();
  }

  get cancelBubble(): boolean {
    return eventSlot(this).isStopped;
  }

  set cancelBubble(value: boolean) {
    if (value) eventSlot(this).isStopped = true;
  }

  composedPath(): Array<object> {
    const { current, isDispatching, path } = eventSlot(this);
    if (current == null || !isDispatching) return [];
    return path
      .filter((item) => shadows.current?.isHidden(item, current) !== true)
      .map((item) => item[EVENT_OWNER]());
  }

  initEvent(
    type: unknown,
    isBubbling: unknown = false,
    isCancelable: unknown = false,
  ): void {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to execute 'initEvent' on 'Event': 1 argument required, but only 0 present.",
      );
    const slot = eventSlot(this);
    if (slot.isDispatching) return;
    slot.isInitialized = true;
    slot.type = String(type);
    slot.bubbles = Boolean(isBubbling);
    slot.cancelable = Boolean(isCancelable);
    slot.isTrusted = false;
    slot.isCanceled = false;
    slot.isStopped = false;
    slot.isImmediateStopped = false;
    slot.target = null;
  }

  preventDefault(): void {
    const slot = eventSlot(this);
    if (slot.cancelable && !slot.isPassive) slot.isCanceled = true;
  }

  stopImmediatePropagation(): void {
    const slot = eventSlot(this);
    slot.isStopped = true;
    slot.isImmediateStopped = true;
  }

  stopPropagation(): void {
    eventSlot(this).isStopped = true;
  }
}

idl(Event, { NONE, CAPTURING_PHASE, AT_TARGET, BUBBLING_PHASE });

type Callback =
  | ((event: Event) => void)
  | { handleEvent: (event: Event) => void };
type ListenerOptions = {
  once?: boolean;
  signal?: AbortSignal;
  capture?: boolean;
  passive?: boolean;
};
type Listener = {
  callback: Callback;
  once: boolean;
  capture: boolean;
  passive: boolean;
  isRemoved: boolean;
  registrar: object | null;
};

const registry = new WeakMap<object, Map<string, Array<Listener>>>();
const PASSIVE_BY_DEFAULT = new Set([
  "touchstart",
  "touchmove",
  "wheel",
  "mousewheel",
]);
const passiveRoots = { isRoot: (_target: object): boolean => false };

export function setPassiveRoots(isRoot: (target: object) => boolean): void {
  passiveRoots.isRoot = isRoot;
}

function listenersOf(target: object): Map<string, Array<Listener>> {
  let map = registry.get(target);
  if (map == null) {
    map = new Map();
    registry.set(target, map);
  }
  return map;
}

export function hasListeners(target: object, type: string): boolean {
  return (registry.get(target)?.get(type)?.length ?? 0) > 0;
}

const listening = new WeakMap<object, Set<EventTarget>>();

export function keepWhileListening(
  page: object,
  target: EventTarget,
  type: string,
): void {
  const kept = listening.get(page) ?? new Set();
  listening.set(page, kept);
  if (hasListeners(target, type)) kept.add(target);
  else kept.delete(target);
}

export function releaseListening(page: object): void {
  listening.delete(page);
}

export function report(error: unknown): void {
  const handler: unknown = Reflect.get(globalThis, "reportError");
  if (typeof handler === "function") {
    Reflect.apply(handler, globalThis, [error]);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}

export const listenerFailures = { count: 0 };

export const operations = {
  during: <T>(_context: string, run: () => T): T => run(),
};

const handlerCallbacks = new WeakSet<object>();

export const currentEvent: { value: Event | undefined } = { value: undefined };

function call(
  { callback, registrar }: Listener,
  owner: object,
  event: Event,
): void {
  const previous = currentEvent.value;
  currentEvent.value = event;
  try {
    if (typeof callback === "function" && handlerCallbacks.has(callback))
      callback.call(owner, event);
    else
      operations.during("", () => {
        callbackRealms.run(callback, registrar, () => {
          if (typeof callback === "function") callback.call(owner, event);
          else callback.handleEvent(event);
        });
      });
  } catch (error) {
    listenerFailures.count += 1;
    report(error);
  } finally {
    currentEvent.value = previous;
  }
}

function isInPhase(listener: Listener, phase: number): boolean {
  if (listener.isRemoved) return false;
  if (phase === CAPTURING_PHASE) return listener.capture;
  return phase !== BUBBLING_PHASE || !listener.capture;
}

function invoke(
  target: EventTarget,
  event: Event,
  slot: EventSlot,
  phase: number,
): void {
  const list = registry.get(target)?.get(slot.type);
  if (list == null || list.length === 0) return;
  const owner = target[EVENT_OWNER]();
  slot.current = target;
  slot.owner = owner;
  for (const listener of list) {
    if (!isInPhase(listener, phase)) continue;
    if (listener.once)
      invokeOn(
        target,
        "removeEventListener",
        slot.type,
        listener.callback,
        listener,
      );
    slot.isPassive = listener.passive;
    call(listener, owner, event);
    slot.isPassive = false;
    if (slot.isImmediateStopped) return;
  }
}

export class LazyHandler {
  readonly compile: (context: string) => unknown;

  constructor(compile: (context: string) => unknown) {
    this.compile = compile;
  }
}

type HandlerState = {
  value: unknown;
  callback: Callback | null;
  registrar: object | null;
};

const handlerStates = new WeakMap<object, Map<string, HandlerState>>();
const handlerTargets = new WeakMap<object, EventTarget>();

export function handlerTarget(owner: object, target: EventTarget): void {
  handlerTargets.set(owner, target);
}

export function handlerTargetOf(owner: object): EventTarget | null {
  return handlerTargets.get(owner) ?? null;
}

export function getHandler(owner: object, name: string, context = ""): unknown {
  const state = handlerStates.get(owner)?.get(name);
  if (state == null) return null;
  if (state.value instanceof LazyHandler)
    state.value = state.value.compile(context);
  return state.value;
}

function runHandler(owner: object, name: string, event: Event): void {
  const value = getHandler(owner, name);
  if (typeof value !== "function") return;
  const handler = value as (...args: Array<unknown>) => unknown;
  const registrar = handlerStates.get(owner)?.get(name)?.registrar ?? null;
  if (
    name === "onerror" &&
    owner === globalThis &&
    event instanceof ErrorEvent
  ) {
    const { message, filename, lineno, colno, error } = event;
    const result = operations.during("", () =>
      callbackRealms.run(handler, registrar, () =>
        Reflect.apply(handler, owner, [
          message,
          filename,
          lineno,
          colno,
          error,
        ]),
      ),
    );
    if (result === true) event.preventDefault();
    return;
  }
  const result = operations.during("", () =>
    callbackRealms.run(handler, registrar, () =>
      Reflect.apply(handler, event.currentTarget ?? owner, [event]),
    ),
  );
  if (result === false) event.preventDefault();
}

export function setHandler(owner: object, name: string, value: unknown): void {
  const target =
    handlerTargets.get(owner) ?? (owner instanceof EventTarget ? owner : null);
  let states = handlerStates.get(owner);
  if (states == null) {
    states = new Map();
    handlerStates.set(owner, states);
  }
  const state = states.get(name);
  const type = name.slice(2);
  if (
    typeof value !== "function" &&
    !(value instanceof LazyHandler) &&
    (typeof value !== "object" || value == null)
  ) {
    if (target != null && state?.callback != null)
      invokeOn(target, "removeEventListener", type, state.callback);
    states.delete(name);
    return;
  }
  const registrar =
    typeof value === "function" ? callbackRealms.registering(value) : null;
  if (state != null) {
    state.value = value;
    state.registrar = registrar;
    return;
  }
  const callback = (event: Event): void => {
    runHandler(owner, name, event);
  };
  handlerCallbacks.add(callback);
  states.set(name, { value, callback, registrar });
  if (target != null) invokeOn(target, "addEventListener", type, callback);
}

const handlerGetters = new WeakSet<object>();

export function isHandlerProperty(target: object, name: string): boolean {
  for (
    let current: object | null = target;
    current != null;
    current = Reflect.getPrototypeOf(current)
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor != null) {
      const getter: unknown = Reflect.get(descriptor, "get");
      return typeof getter === "function" && handlerGetters.has(getter);
    }
  }
  return false;
}

export function handlerAccessor(
  name: string,
  context: string,
  owner?: object,
): PropertyDescriptor {
  const get = function (this: object): unknown {
    return getHandler(owner ?? this, name, context);
  };
  const set = function (this: object, value: unknown): void {
    setHandler(owner ?? this, name, value);
  };
  Object.defineProperty(get, "name", { value: `get ${name}` });
  Object.defineProperty(set, "name", { value: `set ${name}` });
  handlerGetters.add(get);
  return { get, set, enumerable: true, configurable: true };
}

export function withEventHandlers(
  type: { prototype: object },
  names: Array<string>,
): void {
  for (const name of names)
    Object.defineProperty(
      type.prototype,
      `on${name}`,
      handlerAccessor(`on${name}`, ""),
    );
}

function targetOf(self: EventTarget | undefined): EventTarget {
  const owner: object = self ?? globalThis;
  return handlerTargets.get(owner) ?? (owner as EventTarget);
}

export class EventTarget {
  [EVENT_PARENT](_event: Event): EventTarget | null {
    return null;
  }

  [EVENT_OWNER](): object {
    return this;
  }

  addEventListener(
    type: string,
    callback: Callback | null | undefined,
    options: ListenerOptions | boolean = {},
  ): void {
    const target = targetOf(this);
    if (target !== this) {
      invokeOn(target, "addEventListener", type, callback, options);
      return;
    }
    if (callback == null) return;
    const {
      once = false,
      signal,
      capture = false,
      passive = PASSIVE_BY_DEFAULT.has(type) && passiveRoots.isRoot(this),
    } = typeof options === "boolean" ? { capture: options } : options;
    if (signal?.aborted === true) return;
    const listeners = listenersOf(this);
    const list = listeners.get(type) ?? [];
    if (
      list.some(
        (listener) =>
          listener.callback === callback && listener.capture === capture,
      )
    )
      return;
    list.push({
      callback,
      once,
      capture,
      passive,
      isRemoved: false,
      registrar: callbackRealms.registering(callback),
    });
    listeners.set(type, list);
    signal?.addEventListener("abort", () => {
      invokeOn(this, "removeEventListener", type, callback, { capture });
    });
    this[LISTENER_CHANGED](type, callback, capture, true);
  }

  [LISTENER_CHANGED](
    _type: string,
    _callback: Callback,
    _isCapture: boolean,
    _isAdded: boolean,
  ): void {}

  removeEventListener(
    type: string,
    callback: Callback | null | undefined,
    options: boolean | { capture?: boolean } = {},
  ): void {
    const target = targetOf(this);
    if (target !== this) {
      invokeOn(target, "removeEventListener", type, callback, options);
      return;
    }
    const isCapture =
      typeof options === "boolean" ? options : (options.capture ?? false);
    const listeners = registry.get(this);
    const list = listeners?.get(type);
    if (listeners == null || list == null) return;
    const removed = list.find(
      (listener) =>
        listener.callback === callback && listener.capture === isCapture,
    );
    if (removed == null) return;
    removed.isRemoved = true;
    listeners.set(
      type,
      list.filter((listener) => listener !== removed),
    );
    this[LISTENER_CHANGED](type, removed.callback, isCapture, false);
  }

  dispatchEvent(event: Event): boolean {
    const target = targetOf(this);
    if (target !== this)
      return invokeOn(target, "dispatchEvent", event) as boolean;
    if (!(event instanceof Event))
      throw new TypeError(
        "Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.",
      );
    const slot = eventSlot(event);
    if (slot.isDispatching)
      throw new DOMException(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
        "InvalidStateError",
      );
    if (!slot.isInitialized)
      throw new DOMException(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event provided is uninitialized.",
        "InvalidStateError",
      );
    slot.isTrusted = false;
    operations.during(
      "Failed to execute 'dispatchEvent' on 'EventTarget': ",
      () => {
        dispatch(this, event);
      },
    );
    return !slot.isCanceled;
  }
}

idl(EventTarget);

type Step = {
  item: EventTarget;
  target: EventTarget | null;
  related: EventTarget | null;
};

function relatedOf(slot: EventSlot): EventTarget | null {
  return slot.related instanceof EventTarget ? slot.related : null;
}

function eventPath(
  target: EventTarget,
  event: Event,
  related: EventTarget | null,
): Array<Step> {
  const shadow = shadows.current;
  const retarget = (against: EventTarget): EventTarget | null =>
    related == null || shadow == null
      ? related
      : shadow.retarget(related, against);
  const steps: Array<Step> = [];
  let current = target;
  const own = retarget(target);
  if (current !== own || target === related)
    steps.push({ item: target, target, related: own });
  let parent = target[EVENT_PARENT](event);
  while (parent != null) {
    const adjusted = retarget(parent);
    if (shadow == null || shadow.isInScope(current, parent))
      steps.push({ item: parent, target: null, related: adjusted });
    else if (parent === adjusted) break;
    else {
      current = parent;
      steps.push({ item: parent, target: parent, related: adjusted });
    }
    parent = parent[EVENT_PARENT](event);
  }
  return steps;
}

const ACTIVATION_LIFESPAN = 5000;
const ACTIVATION = Symbol.for("nativium.activation");

type Activation = {
  last: number;
  hasHistoryAction: boolean;
  hasBeenActive: boolean;
};

function activation(): Activation {
  const existing: unknown = Reflect.get(globalThis, ACTIVATION);
  if (existing != null) return existing as Activation;
  const created = {
    last: -Infinity,
    hasHistoryAction: false,
    hasBeenActive: false,
  };
  Reflect.set(globalThis, ACTIVATION, created);
  return created;
}

export const activationHooks: {
  activate: (() => void) | null;
  reset: (() => void) | null;
} = { activate: null, reset: null };

export function hasHistoryActivation(): boolean {
  return activation().hasHistoryAction;
}

export function consumeHistoryActivation(): void {
  activation().hasHistoryAction = false;
}

function isActivating(event: Event, { isTrusted, type }: EventSlot): boolean {
  if (!isTrusted) return false;
  if (event instanceof KeyboardEvent)
    return type === "keydown" && event.key !== "Escape";
  if (event instanceof PointerEvent)
    return (
      type === (event.pointerType === "mouse" ? "pointerdown" : "pointerup")
    );
  return type === "mousedown" || type === "touchend";
}

export class UserActivation {
  get hasBeenActive(): boolean {
    return activation().hasBeenActive;
  }

  get isActive(): boolean {
    return performance.now() - activation().last <= ACTIVATION_LIFESPAN;
  }
}

idl(UserActivation);

export const userActivation = new UserActivation();

const autoplay = { isAllowed: false };

export function allowAutoplay(isAllowed: boolean): void {
  autoplay.isAllowed = isAllowed;
}

export function isAutoplayAllowed(): boolean {
  return autoplay.isAllowed || userActivation.hasBeenActive;
}

export function grantActivation(): void {
  const state = activation();
  state.hasBeenActive = true;
  state.last = performance.now();
}

export function consumeActivation(): void {
  activation().last = -Infinity;
}

export function resetActivation(): void {
  Reflect.deleteProperty(globalThis, ACTIVATION);
  activationHooks.reset?.();
}

function invokeStep(
  step: Step,
  target: EventTarget,
  event: Event,
  slot: EventSlot,
  phase: number,
): void {
  if (slot.isStopped) return;
  slot.target = target[EVENT_OWNER]();
  if (step.related != null || relatedOf(slot) != null)
    slot.related = step.related?.[EVENT_OWNER]() ?? null;
  slot.phase = step.target == null ? phase : AT_TARGET;
  invoke(step.item, event, slot, phase);
}

export const timedDispatch: {
  observe: ((event: Event, start: number, end: number) => void) | null;
  begin: ((event: Event) => void) | null;
} = { observe: null, begin: null };

export function dispatch(
  target: EventTarget,
  event: Event,
  override: EventTarget | null = null,
): void {
  const slot = eventSlot(event);
  const observe = slot.isTrusted ? timedDispatch.observe : null;
  if (observe != null) timedDispatch.begin?.(event);
  const start = observe == null ? 0 : performance.now();
  if (isActivating(event, slot)) {
    const state = activation();
    state.hasBeenActive = true;
    state.last = performance.now();
    state.hasHistoryAction = true;
    activationHooks.activate?.();
  }
  const related = relatedOf(slot);
  slot.dispatchTarget = target;
  const steps = eventPath(target, event, related);
  const targets: Array<EventTarget> = [];
  let final: EventTarget = target;
  for (const step of steps) {
    final = override ?? step.target ?? final;
    targets.push(final);
  }
  slot.path = steps.map((step) => step.item);
  slot.target = (override ?? target)[EVENT_OWNER]();
  slot.isDispatching = true;
  for (const [index, step] of [...steps.entries()].toReversed())
    invokeStep(step, targets[index] ?? target, event, slot, CAPTURING_PHASE);
  for (const [index, step] of steps.entries())
    if (step.target != null || slot.bubbles)
      invokeStep(step, targets[index] ?? target, event, slot, BUBBLING_PHASE);
  slot.target = final[EVENT_OWNER]();
  if (related != null)
    slot.related = (steps.at(-1)?.related ?? related)[EVENT_OWNER]();
  slot.phase = NONE;
  slot.owner = null;
  slot.current = null;
  slot.isDispatching = false;
  slot.isStopped = false;
  slot.isImmediateStopped = false;
  observe?.(event, start, performance.now());
}

export function family<T extends object>(
  key: keyof T & string,
): {
  init: (event: Event, data: T) => void;
  of: (event: object) => EventSlot & T;
} {
  return {
    init: (event, data) => {
      Object.assign(eventSlot(event), data);
    },
    of: (event) => {
      const slot = eventSlot(event);
      if (!Object.hasOwn(slot, key)) throw illegal();
      return slot as EventSlot & T;
    },
  };
}

type UIEventInit = EventInit & { detail?: number; view?: unknown };

const ui = family<{ detail: number; view: unknown }>("view");

export function reinitialized<T>(
  event: Event,
  brand: (event: Event) => T,
  owner: string,
  method: string,
  args: Array<unknown>,
): T | null {
  brand(event);
  if (args.length === 0) throw missingArguments(owner, 1, 0, method);
  if (eventSlot(event).isDispatching) return null;
  event.initEvent(String(args[0]), Boolean(args[1]), Boolean(args[2]));
  return brand(event);
}

export class UIEvent extends Event {
  constructor(type: string, init: UIEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("UIEvent", 1, 0);
    super(type, init);
    ui.init(this, { detail: int32(init.detail ?? 0), view: init.view ?? null });
  }

  get view(): unknown {
    return ui.of(this).view;
  }

  get detail(): number {
    return ui.of(this).detail;
  }

  get sourceCapabilities(): null {
    ui.of(this);
    return null;
  }

  get which(): number {
    const slot = ui.of(this) as EventSlot & Partial<MouseData & KeyboardData>;
    if (slot.keyCode != null) return slot.keyCode;
    if (slot.buttons != null) return (slot.button ?? 0) + 1;
    return 0;
  }

  initUIEvent(...args: Array<unknown>): void {
    const slot = reinitialized(this, ui.of, "UIEvent", "initUIEvent", args);
    if (slot == null) return;
    slot.view = args[3] ?? null;
    slot.detail = int32(args[4] ?? 0);
  }

  get pseudoTarget(): null {
    ui.of(this);
    return null;
  }
}

const custom = family<{ customDetail: unknown }>("customDetail");

export class CustomEvent<T = unknown> extends Event {
  constructor(type: string, init: EventInit & { detail?: T } = {}) {
    if (arguments.length === 0) throw missingArguments("CustomEvent", 1, 0);
    super(type, init);
    custom.init(this, { customDetail: init.detail ?? null });
  }

  get detail(): T | null {
    return custom.of(this).customDetail as T | null;
  }

  initCustomEvent(...args: Array<unknown>): void {
    const slot = reinitialized(
      this,
      custom.of,
      "CustomEvent",
      "initCustomEvent",
      args,
    );
    if (slot == null) return;
    slot.customDetail = args[3] ?? null;
  }
}

const EXTRA_MODIFIERS = [
  "AltGraph",
  "CapsLock",
  "Fn",
  "FnLock",
  "Hyper",
  "NumLock",
  "ScrollLock",
  "Super",
  "Symbol",
  "SymbolLock",
] as const;

type ModifierInit = {
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
} & Partial<Record<`modifier${(typeof EXTRA_MODIFIERS)[number]}`, boolean>>;

type Modifiers = {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  modifierStates?: Set<string>;
};

const modifiers = family<Modifiers>("metaKey");

export const accelerator: { modifier: () => string } = {
  modifier: () => "Control",
};

function setModifiers(event: Event, init: ModifierInit): void {
  const slot = eventSlot(event) as EventSlot & Modifiers;
  slot.ctrlKey = init.ctrlKey ?? false;
  slot.shiftKey = init.shiftKey ?? false;
  slot.altKey = init.altKey ?? false;
  slot.metaKey = init.metaKey ?? false;
  slot.modifierStates = new Set(
    EXTRA_MODIFIERS.filter((name) => init[`modifier${name}`] === true),
  );
}

function isModifierActive(event: object, key: string): boolean {
  const slot = modifiers.of(event);
  switch (key) {
    case "Control": {
      return slot.ctrlKey;
    }
    case "Shift": {
      return slot.shiftKey;
    }
    case "Alt": {
      return slot.altKey;
    }
    case "Meta": {
      return slot.metaKey;
    }
    case "Accel": {
      const modifier = accelerator.modifier();
      return modifier !== "" && isModifierActive(event, modifier);
    }
    default: {
      return slot.modifierStates?.has(key) === true;
    }
  }
}

export function scroll(axis: "scrollX" | "scrollY"): number {
  const value: unknown = Reflect.get(globalThis, axis);
  return typeof value === "number" ? value : 0;
}

export type MouseEventInit = UIEventInit &
  ModifierInit & {
    button?: number;
    buttons?: number;
    clientX?: number;
    clientY?: number;
    screenX?: number;
    screenY?: number;
    movementX?: number;
    movementY?: number;
    relatedTarget?: EventTarget | null;
  };

type MouseData = {
  button: number;
  buttons: number;
  clientX: number;
  clientY: number;
  screenX: number;
  screenY: number;
  pageX: number;
  pageY: number;
  movementX: number;
  movementY: number;
};

type Box = {
  getBoundingClientRect: () => { left: number; top: number };
  clientLeft?: number;
  clientTop?: number;
  parentElement?: Box | null;
};

function isBox(value: unknown): value is Box {
  return (
    typeof (value as Partial<Box> | null)?.getBoundingClientRect === "function"
  );
}

function isPositioned(box: Box): boolean {
  const styles: unknown = Reflect.get(globalThis, "getComputedStyle");
  if (typeof styles !== "function") return false;
  const style: unknown = Reflect.apply(styles, globalThis, [box]);
  return Reflect.get(style as object, "position") !== "static";
}

function isFractional(slot: EventSlot): boolean {
  return Object.hasOwn(slot, "pointerType");
}

function coordinate(
  slot: MouseData & EventSlot,
  key: "screenX" | "screenY" | "clientX" | "clientY" | "pageX" | "pageY",
): number {
  return isFractional(slot) ? slot[key] : Math.floor(slot[key]);
}

function offsetOf(slot: MouseData & EventSlot, axis: "x" | "y"): number {
  const { target } = slot;
  let offset = axis === "x" ? slot.pageX : slot.pageY;
  if (isBox(target)) {
    const rect = target.getBoundingClientRect();
    offset =
      axis === "x"
        ? slot.clientX - rect.left - (target.clientLeft ?? 0)
        : slot.clientY - rect.top - (target.clientTop ?? 0);
  }
  if (isFractional(slot)) return offset;
  return Math.sign(offset) * Math.round(Math.abs(offset)) || 0;
}

function layerOf(slot: MouseData & EventSlot, axis: "x" | "y"): number {
  let layer: Box | null | undefined = isBox(slot.target) ? slot.target : null;
  while (layer != null && !isPositioned(layer))
    layer = readOn(layer, "parentElement") as Box | null;
  let position = axis === "x" ? slot.pageX : slot.pageY;
  if (layer != null) {
    const rect = layer.getBoundingClientRect();
    position -=
      axis === "x"
        ? rect.left + scroll("scrollX")
        : rect.top + scroll("scrollY");
  }
  return int32(
    Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.floor(position))),
  );
}

function isLeaving(type: string): boolean {
  return type === "mouseout" || type === "mouseleave";
}

const mouse = family<MouseData & Modifiers>("buttons");

export class MouseEvent extends UIEvent {
  constructor(type: string, init: MouseEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("MouseEvent", 1, 0);
    super(type, init);
    setModifiers(this, init);
    const slot = eventSlot(this) as EventSlot & MouseData;
    const read = member(new.target, "MouseEventInit");
    const clientX = read(init.clientX ?? 0, "clientX");
    const clientY = read(init.clientY ?? 0, "clientY");
    slot.button = init.button ?? 0;
    slot.buttons = init.buttons ?? 0;
    slot.clientX = clientX;
    slot.clientY = clientY;
    slot.screenX = read(init.screenX ?? 0, "screenX");
    slot.screenY = read(init.screenY ?? 0, "screenY");
    slot.pageX = clientX + scroll("scrollX");
    slot.pageY = clientY + scroll("scrollY");
    slot.movementX = int32(init.movementX ?? 0);
    slot.movementY = int32(init.movementY ?? 0);
    slot.related = init.relatedTarget ?? null;
  }

  get screenX(): number {
    return coordinate(mouse.of(this), "screenX");
  }

  get screenY(): number {
    return coordinate(mouse.of(this), "screenY");
  }

  get clientX(): number {
    return coordinate(mouse.of(this), "clientX");
  }

  get clientY(): number {
    return coordinate(mouse.of(this), "clientY");
  }

  get ctrlKey(): boolean {
    return mouse.of(this).ctrlKey;
  }

  get shiftKey(): boolean {
    return mouse.of(this).shiftKey;
  }

  get altKey(): boolean {
    return mouse.of(this).altKey;
  }

  get metaKey(): boolean {
    return mouse.of(this).metaKey;
  }

  get button(): number {
    return mouse.of(this).button;
  }

  get buttons(): number {
    return mouse.of(this).buttons;
  }

  get relatedTarget(): EventTarget | null {
    return mouse.of(this).related as EventTarget | null;
  }

  get pageX(): number {
    return coordinate(mouse.of(this), "pageX");
  }

  get pageY(): number {
    return coordinate(mouse.of(this), "pageY");
  }

  get x(): number {
    return coordinate(mouse.of(this), "clientX");
  }

  get y(): number {
    return coordinate(mouse.of(this), "clientY");
  }

  get offsetX(): number {
    return offsetOf(mouse.of(this), "x");
  }

  get offsetY(): number {
    return offsetOf(mouse.of(this), "y");
  }

  get movementX(): number {
    return mouse.of(this).movementX;
  }

  get movementY(): number {
    return mouse.of(this).movementY;
  }

  get fromElement(): unknown {
    const slot = mouse.of(this);
    return isLeaving(slot.type) ? slot.target : slot.related;
  }

  get toElement(): unknown {
    const slot = mouse.of(this);
    return isLeaving(slot.type) ? slot.related : slot.target;
  }

  get layerX(): number {
    return layerOf(mouse.of(this), "x");
  }

  get layerY(): number {
    return layerOf(mouse.of(this), "y");
  }

  getModifierState(key: string): boolean {
    return isModifierActive(this, key);
  }

  initMouseEvent(...args: Array<unknown>): void {
    const slot = reinitialized(
      this,
      mouse.of,
      "MouseEvent",
      "initMouseEvent",
      args,
    );
    if (slot == null) return;
    Object.assign(slot, { view: args[3] ?? null, detail: int32(args[4] ?? 0) });
    slot.screenX = int32(args[5] ?? 0);
    slot.screenY = int32(args[6] ?? 0);
    slot.clientX = int32(args[7] ?? 0);
    slot.clientY = int32(args[8] ?? 0);
    slot.pageX = slot.clientX + scroll("scrollX");
    slot.pageY = slot.clientY + scroll("scrollY");
    slot.ctrlKey = Boolean(args[9]);
    slot.altKey = Boolean(args[10]);
    slot.shiftKey = Boolean(args[11]);
    slot.metaKey = Boolean(args[12]);
    slot.button = Int16Array.of(Number(args[13] ?? 0))[0] ?? 0;
    slot.related = args[14] ?? null;
  }
}

export type WheelEventInit = MouseEventInit & {
  deltaX?: number;
  deltaY?: number;
  deltaZ?: number;
  deltaMode?: number;
  wheelDeltaX?: number;
  wheelDeltaY?: number;
  momentum?: boolean;
};

type WheelData = {
  deltaX: number;
  deltaY: number;
  deltaZ: number;
  deltaMode: number;
  wheelDeltaX: number;
  wheelDeltaY: number;
  momentum: boolean;
};

const wheel = family<WheelData>("deltaMode");

function wheelDelta(delta: number): number {
  return (
    Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.trunc(delta))) || 0
  );
}

export class WheelEvent extends MouseEvent {
  constructor(type: string, init: WheelEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("WheelEvent", 1, 0);
    super(type, init);
    const read = member(new.target, "WheelEventInit");
    const deltaX = read(init.deltaX ?? 0, "deltaX");
    const deltaY = read(init.deltaY ?? 0, "deltaY");
    const deltaZ = read(init.deltaZ ?? 0, "deltaZ");
    const wheelDeltaX = int32(init.wheelDeltaX ?? 0) || wheelDelta(deltaX);
    const wheelDeltaY = int32(init.wheelDeltaY ?? 0) || wheelDelta(deltaY);
    wheel.init(this, {
      deltaX: deltaX || -wheelDeltaX || 0,
      deltaY: deltaY || -wheelDeltaY || 0,
      deltaZ,
      deltaMode: Number(init.deltaMode ?? 0) >>> 0,
      wheelDeltaX,
      wheelDeltaY,
      momentum: Boolean(init.momentum),
    });
  }

  get deltaX(): number {
    return wheel.of(this).deltaX;
  }

  get deltaY(): number {
    return wheel.of(this).deltaY;
  }

  get deltaZ(): number {
    return wheel.of(this).deltaZ;
  }

  get deltaMode(): number {
    return wheel.of(this).deltaMode;
  }

  get wheelDeltaX(): number {
    return wheel.of(this).wheelDeltaX;
  }

  get wheelDeltaY(): number {
    return wheel.of(this).wheelDeltaY;
  }

  get wheelDelta(): number {
    const slot = wheel.of(this);
    return slot.wheelDeltaY || slot.wheelDeltaX;
  }

  get momentum(): boolean {
    return wheel.of(this).momentum;
  }
}

export type PointerEventInit = MouseEventInit & {
  pointerId?: number;
  pointerType?: string;
  isPrimary?: boolean;
  width?: number;
  height?: number;
  pressure?: number;
  tangentialPressure?: number;
  tiltX?: number;
  tiltY?: number;
  twist?: number;
  altitudeAngle?: number;
  azimuthAngle?: number;
  coalescedEvents?: Iterable<PointerEvent>;
  predictedEvents?: Iterable<PointerEvent>;
};

type PointerData = {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  width: number;
  height: number;
  pressure: number;
  tangentialPressure: number;
  tiltX: number;
  tiltY: number;
  twist: number;
  altitudeAngle: number;
  azimuthAngle: number;
};

const HALF_PI = Math.PI / 2;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function azimuthFromTilt(tiltX: number, tiltY: number): number {
  if (tiltX === 0) {
    if (tiltY > 0) return HALF_PI;
    return tiltY < 0 ? 3 * HALF_PI : 0;
  }
  if (tiltY === 0) return tiltX < 0 ? Math.PI : 0;
  if (Math.abs(tiltX) === 90 || Math.abs(tiltY) === 90) return 0;
  const azimuth = Math.atan2(
    Math.tan(radians(tiltY)),
    Math.tan(radians(tiltX)),
  );
  return azimuth >= 0 ? azimuth : azimuth + 2 * Math.PI;
}

function altitudeFromTilt(tiltX: number, tiltY: number): number {
  const x = radians(tiltX);
  const y = radians(tiltY);
  if (Math.abs(x) === HALF_PI || Math.abs(y) === HALF_PI) return 0;
  if (x === 0) return HALF_PI - Math.abs(y);
  if (y === 0) return HALF_PI - Math.abs(x);
  return Math.atan(1 / Math.hypot(Math.tan(x), Math.tan(y)));
}

function tiltFromAngles(
  azimuth: number,
  altitude: number,
  project: (angle: number) => number,
): number {
  if (altitude === HALF_PI) return 0;
  return (
    Math.round(
      (Math.atan(project(azimuth) / Math.tan(altitude)) * 180) / Math.PI,
    ) || 0
  );
}

const pointer = family<PointerData>("pointerType");

const pointerLists = new WeakMap<
  object,
  { coalesced: Array<PointerEvent>; predicted: Array<PointerEvent> }
>();

function pointerList(value: unknown, member: string): Array<PointerEvent> {
  if (value === undefined) return [];
  const context = `Failed to construct 'PointerEvent': Failed to read the '${member}' property from 'PointerEventInit': `;
  if (
    typeof value !== "object" ||
    value == null ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${context}The provided value cannot be converted to a sequence.`,
    );
  const list: Array<PointerEvent> = [];
  for (const item of value as Iterable<unknown>) {
    if (!(item instanceof PointerEvent))
      throw new TypeError(
        `${context}Failed to convert value to 'PointerEvent'.`,
      );
    list.push(item);
  }
  return list;
}

export class PointerEvent extends MouseEvent {
  constructor(type: string, init: PointerEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("PointerEvent", 1, 0);
    super(type, init);
    const slot = eventSlot(this) as EventSlot & PointerData;
    const read = member(new.target, "PointerEventInit");
    const altitudeAngle = read(init.altitudeAngle ?? HALF_PI, "altitudeAngle");
    const azimuthAngle = read(init.azimuthAngle ?? 0, "azimuthAngle");
    slot.height = read(init.height ?? 1, "height");
    slot.pointerId = init.pointerId ?? 0;
    slot.pressure = Math.fround(read(init.pressure ?? 0, "pressure", "float"));
    slot.tangentialPressure = Math.fround(
      read(init.tangentialPressure ?? 0, "tangentialPressure", "float"),
    );
    slot.width = read(init.width ?? 1, "width");
    slot.twist = int32(init.twist ?? 0);
    slot.pointerType = init.pointerType ?? "";
    slot.isPrimary = init.isPrimary ?? false;
    pointerLists.set(this, {
      coalesced: pointerList(init.coalescedEvents, "coalescedEvents"),
      predicted: pointerList(init.predictedEvents, "predictedEvents"),
    });
    const hasTilt = init.tiltX !== undefined || init.tiltY !== undefined;
    const hasAngle =
      init.altitudeAngle !== undefined || init.azimuthAngle !== undefined;
    slot.tiltX = int32(init.tiltX ?? 0);
    slot.tiltY = int32(init.tiltY ?? 0);
    slot.azimuthAngle = azimuthAngle;
    slot.altitudeAngle = altitudeAngle;
    if (hasTilt && !hasAngle) {
      slot.azimuthAngle = azimuthFromTilt(slot.tiltX, slot.tiltY);
      slot.altitudeAngle = altitudeFromTilt(slot.tiltX, slot.tiltY);
    }
    if (!hasAngle || hasTilt) {
      return;
    }

    slot.tiltX = tiltFromAngles(
      slot.azimuthAngle,
      slot.altitudeAngle,
      Math.cos,
    );
    slot.tiltY = tiltFromAngles(
      slot.azimuthAngle,
      slot.altitudeAngle,
      Math.sin,
    );
  }

  get pointerId(): number {
    return pointer.of(this).pointerId;
  }

  get width(): number {
    return pointer.of(this).width;
  }

  get height(): number {
    return pointer.of(this).height;
  }

  get pressure(): number {
    return pointer.of(this).pressure;
  }

  get tiltX(): number {
    return pointer.of(this).tiltX;
  }

  get tiltY(): number {
    return pointer.of(this).tiltY;
  }

  get azimuthAngle(): number {
    return pointer.of(this).azimuthAngle;
  }

  get altitudeAngle(): number {
    return pointer.of(this).altitudeAngle;
  }

  get tangentialPressure(): number {
    return pointer.of(this).tangentialPressure;
  }

  get twist(): number {
    return pointer.of(this).twist;
  }

  get pointerType(): string {
    return pointer.of(this).pointerType;
  }

  get isPrimary(): boolean {
    return pointer.of(this).isPrimary;
  }

  get persistentDeviceId(): number {
    pointer.of(this);
    return 0;
  }

  getCoalescedEvents(): Array<PointerEvent> {
    pointer.of(this);
    return [...(pointerLists.get(this)?.coalesced ?? [])];
  }

  getPredictedEvents(): Array<PointerEvent> {
    pointer.of(this);
    return [...(pointerLists.get(this)?.predicted ?? [])];
  }
}

const secureMembers = new Map<string, PropertyDescriptor | undefined>();

export function exposeSecureMembers(isSecure: boolean): void {
  if (!secureMembers.has("getCoalescedEvents"))
    secureMembers.set(
      "getCoalescedEvents",
      Object.getOwnPropertyDescriptor(
        PointerEvent.prototype,
        "getCoalescedEvents",
      ),
    );
  const descriptor = secureMembers.get("getCoalescedEvents");
  if (isSecure && descriptor != null)
    Object.defineProperty(
      PointerEvent.prototype,
      "getCoalescedEvents",
      descriptor,
    );
  else Reflect.deleteProperty(PointerEvent.prototype, "getCoalescedEvents");
}

export type TouchInit = {
  identifier: number;
  target: EventTarget | object;
  clientX?: number;
  clientY?: number;
  screenX?: number;
  screenY?: number;
  pageX?: number;
  pageY?: number;
  radiusX?: number;
  radiusY?: number;
  rotationAngle?: number;
  force?: number;
};

const touches = slotted<Required<TouchInit>>();

export class Touch {
  constructor(init: TouchInit) {
    touches.slots.set(this, {
      identifier: init.identifier,
      target: init.target,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      screenX: init.screenX ?? 0,
      screenY: init.screenY ?? 0,
      pageX: init.pageX ?? 0,
      pageY: init.pageY ?? 0,
      radiusX: init.radiusX ?? 0,
      radiusY: init.radiusY ?? 0,
      rotationAngle: init.rotationAngle ?? 0,
      force: init.force ?? 0,
    });
  }

  get identifier(): number {
    return touches.slot(this).identifier;
  }

  get target(): EventTarget | object {
    return touches.slot(this).target;
  }

  get screenX(): number {
    return touches.slot(this).screenX;
  }

  get screenY(): number {
    return touches.slot(this).screenY;
  }

  get clientX(): number {
    return touches.slot(this).clientX;
  }

  get clientY(): number {
    return touches.slot(this).clientY;
  }

  get pageX(): number {
    return touches.slot(this).pageX;
  }

  get pageY(): number {
    return touches.slot(this).pageY;
  }

  get radiusX(): number {
    return touches.slot(this).radiusX;
  }

  get radiusY(): number {
    return touches.slot(this).radiusY;
  }

  get rotationAngle(): number {
    return touches.slot(this).rotationAngle;
  }

  get force(): number {
    return touches.slot(this).force;
  }
}

const touchLists = slotted<Array<Touch>>();

export class TouchList {
  readonly [index: number]: Touch;

  constructor(list: Array<Touch> = []) {
    touchLists.slots.set(this, list);
    for (const [index, touch] of list.entries())
      Object.defineProperty(this, index, {
        value: touch,
        enumerable: true,
        configurable: true,
      });
  }

  get length(): number {
    return touchLists.slot(this).length;
  }

  item(index: number): Touch | null {
    return touchLists.slot(this)[index] ?? null;
  }

  *[Symbol.iterator](): Generator<Touch> {
    yield* touchLists.slot(this);
  }
}

export type TouchEventInit = UIEventInit &
  ModifierInit & {
    touches?: Array<Touch>;
    targetTouches?: Array<Touch>;
    changedTouches?: Array<Touch>;
  };

type TouchData = {
  touches: TouchList;
  targetTouches: TouchList;
  changedTouches: TouchList;
};

const touch = family<TouchData & Modifiers>("changedTouches");

export class TouchEvent extends UIEvent {
  constructor(type: string, init: TouchEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("TouchEvent", 1, 0);
    super(type, init);
    setModifiers(this, init);
    const slot = eventSlot(this) as EventSlot & TouchData;
    slot.touches = new TouchList(init.touches);
    slot.targetTouches = new TouchList(init.targetTouches);
    slot.changedTouches = new TouchList(init.changedTouches);
  }

  get touches(): TouchList {
    return touch.of(this).touches;
  }

  get targetTouches(): TouchList {
    return touch.of(this).targetTouches;
  }

  get changedTouches(): TouchList {
    return touch.of(this).changedTouches;
  }

  get altKey(): boolean {
    return touch.of(this).altKey;
  }

  get metaKey(): boolean {
    return touch.of(this).metaKey;
  }

  get ctrlKey(): boolean {
    return touch.of(this).ctrlKey;
  }

  get shiftKey(): boolean {
    return touch.of(this).shiftKey;
  }
}

export type KeyboardEventInit = UIEventInit &
  ModifierInit & {
    key?: string;
    code?: string;
    repeat?: boolean;
    isComposing?: boolean;
    location?: number;
    keyCode?: number;
    charCode?: number;
  };

type KeyboardData = {
  key: string;
  code: string;
  location: number;
  repeat: boolean;
  keyComposing: boolean;
  charCode: number;
  keyCode: number;
};

const keyboard = family<KeyboardData & Modifiers>("keyComposing");

export class KeyboardEvent extends UIEvent {
  constructor(type: string, init: KeyboardEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("KeyboardEvent", 1, 0);
    super(type, init);
    setModifiers(this, init);
    const slot = eventSlot(this) as EventSlot & KeyboardData;
    slot.key = init.key ?? "";
    slot.code = init.code ?? "";
    slot.location = init.location ?? 0;
    slot.repeat = init.repeat ?? false;
    slot.keyComposing = init.isComposing ?? false;
    slot.charCode = init.charCode ?? 0;
    slot.keyCode = init.keyCode ?? 0;
  }

  get key(): string {
    return keyboard.of(this).key;
  }

  get code(): string {
    return keyboard.of(this).code;
  }

  get location(): number {
    return keyboard.of(this).location;
  }

  get ctrlKey(): boolean {
    return keyboard.of(this).ctrlKey;
  }

  get shiftKey(): boolean {
    return keyboard.of(this).shiftKey;
  }

  get altKey(): boolean {
    return keyboard.of(this).altKey;
  }

  get metaKey(): boolean {
    return keyboard.of(this).metaKey;
  }

  get repeat(): boolean {
    return keyboard.of(this).repeat;
  }

  get isComposing(): boolean {
    return keyboard.of(this).keyComposing;
  }

  get charCode(): number {
    return keyboard.of(this).charCode;
  }

  get keyCode(): number {
    return keyboard.of(this).keyCode;
  }

  getModifierState(key: string): boolean {
    return isModifierActive(this, key);
  }

  initKeyboardEvent(...args: Array<unknown>): void {
    const slot = reinitialized(
      this,
      keyboard.of,
      "KeyboardEvent",
      "initKeyboardEvent",
      args,
    );
    if (slot == null) return;
    Object.assign(slot, { view: args[3] ?? null });

    slot.location = Number(args[5] ?? 0) >>> 0;
    slot.ctrlKey = Boolean(args[6]);
    slot.altKey = Boolean(args[7]);
    slot.shiftKey = Boolean(args[8]);
    slot.metaKey = Boolean(args[9]);
  }
}

const focus = family<{ isFocus: true }>("isFocus");

export class FocusEvent extends UIEvent {
  constructor(
    type: string,
    init: UIEventInit & { relatedTarget?: EventTarget | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("FocusEvent", 1, 0);
    super(type, init);
    focus.init(this, { isFocus: true });
    eventSlot(this).related = init.relatedTarget ?? null;
  }

  get relatedTarget(): EventTarget | null {
    return focus.of(this).related as EventTarget | null;
  }
}

export type InputEventInit = UIEventInit & {
  data?: string | null;
  dataTransfer?: object | null;
  inputType?: string;
  isComposing?: boolean;
};

const input = family<{
  inputData: string | null;
  inputType: string;
  inputComposing: boolean;
  dataTransfer: object | null;
}>("inputType");

export class InputEvent extends UIEvent {
  constructor(type: string, init: InputEventInit = {}) {
    if (arguments.length === 0) throw missingArguments("InputEvent", 1, 0);
    super(type, init);
    input.init(this, {
      inputData: init.data ?? null,
      inputType: init.inputType ?? "",
      inputComposing: init.isComposing ?? false,
      dataTransfer: init.dataTransfer ?? null,
    });
  }

  get data(): string | null {
    return input.of(this).inputData;
  }

  get isComposing(): boolean {
    return input.of(this).inputComposing;
  }

  get inputType(): string {
    return input.of(this).inputType;
  }

  get dataTransfer(): object | null {
    return input.of(this).dataTransfer;
  }

  getTargetRanges(): Array<unknown> {
    input.of(this);
    return [];
  }
}

const composition = family<{ compositionData: string }>("compositionData");

export class CompositionEvent extends UIEvent {
  constructor(type: string, init: UIEventInit & { data?: unknown } = {}) {
    if (arguments.length === 0)
      throw missingArguments("CompositionEvent", 1, 0);
    super(type, init);
    composition.init(this, { compositionData: domString(init.data) });
  }

  get data(): string {
    return composition.of(this).compositionData;
  }

  initCompositionEvent(...args: Array<unknown>): void {
    const slot = reinitialized(
      this,
      composition.of,
      "CompositionEvent",
      "initCompositionEvent",
      args,
    );
    if (slot == null) return;
    Object.assign(slot, { view: args[3] ?? null });
    slot.compositionData = domString(args[4]);
  }
}

const snap = family<{
  snapTargetBlock: EventTarget | null;
  snapTargetInline: EventTarget | null;
}>("snapTargetBlock");

const SNAP = Symbol("SnapEvent");

type SnapEventInit = EventInit & {
  snapTargetBlock?: EventTarget | null;
  snapTargetInline?: EventTarget | null;
};

export class SnapEvent extends Event {
  constructor(...args: [token?: symbol, type?: string, init?: SnapEventInit]) {
    const [token, type = "", init = {}] = args;
    if (token !== SNAP)
      throw new TypeError(
        "Failed to construct 'SnapEvent': Illegal constructor",
      );
    super(type, init);
    snap.init(this, {
      snapTargetBlock: init.snapTargetBlock ?? null,
      snapTargetInline: init.snapTargetInline ?? null,
    });
  }

  get snapTargetBlock(): EventTarget | null {
    return snap.of(this).snapTargetBlock;
  }

  get snapTargetInline(): EventTarget | null {
    return snap.of(this).snapTargetInline;
  }
}

const submit = family<{ submitter: EventTarget | null }>("submitter");

export function createSnapEvent(type: string, init: SnapEventInit): SnapEvent {
  return new SnapEvent(SNAP, type, init);
}

export class SubmitEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { submitter?: EventTarget | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("SubmitEvent", 1, 0);
    super(type, init);
    submit.init(this, { submitter: init.submitter ?? null });
  }

  get submitter(): EventTarget | null {
    return submit.of(this).submitter;
  }
}

const formData = family<{ formData: object }>("formData");

export class FormDataEvent extends Event {
  constructor(type: string, init: EventInit & { formData: object }) {
    if (arguments.length < 2)
      throw missingArguments("FormDataEvent", 2, arguments.length);
    if ((init as Partial<typeof init> | null)?.formData === undefined)
      throw new TypeError(
        "Failed to construct 'FormDataEvent': Failed to read the 'formData' property from 'FormDataEventInit': Required member is undefined.",
      );
    super(type, init);
    formData.init(this, { formData: init.formData });
  }

  get formData(): object {
    return formData.of(this).formData;
  }
}

const toggle = family<{
  oldState: string;
  newState: string;
  source: EventTarget | null;
}>("oldState");

export class ToggleEvent extends Event {
  constructor(
    type: string,
    init: EventInit & {
      oldState?: string;
      newState?: string;
      source?: EventTarget | null;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("ToggleEvent", 1, 0);
    super(type, init);
    toggle.init(this, {
      oldState: init.oldState ?? "",
      newState: init.newState ?? "",
      source: init.source ?? null,
    });
  }

  get oldState(): string {
    return toggle.of(this).oldState;
  }

  get newState(): string {
    return toggle.of(this).newState;
  }

  get source(): EventTarget | null {
    return toggle.of(this).source;
  }
}

const visibility = family<{ skipped: boolean }>("skipped");

export class ContentVisibilityAutoStateChangeEvent extends Event {
  constructor(type: string, init: EventInit & { skipped?: boolean } = {}) {
    if (arguments.length === 0)
      throw missingArguments("ContentVisibilityAutoStateChangeEvent", 1, 0);
    super(type, init);
    visibility.init(this, { skipped: Boolean(init.skipped) });
  }

  get skipped(): boolean {
    return visibility.of(this).skipped;
  }
}

const commands = family<{ command: string; source: EventTarget | null }>(
  "command",
);

export class CommandEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { command?: string; source?: EventTarget | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("CommandEvent", 1, 0);
    const { source } = init;
    if (source != null && !(source instanceof Element))
      throw new TypeError(
        "Failed to construct 'CommandEvent': Failed to read the 'source' property from 'CommandEventInit': Failed to convert value to 'Element'.",
      );
    super(type, init);
    commands.init(this, {
      command: init.command ?? "",
      source: source ?? null,
    });
  }

  get source(): EventTarget | null {
    return commands.of(this).source;
  }

  get command(): string {
    return commands.of(this).command;
  }
}

const popState = family<{ state: unknown; hasUAVisualTransition: boolean }>(
  "state",
);

export class PopStateEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { state?: unknown; hasUAVisualTransition?: boolean } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("PopStateEvent", 1, 0);
    super(type, init);
    const hasUAVisualTransition = Boolean(init.hasUAVisualTransition);
    popState.init(this, { state: init.state ?? null, hasUAVisualTransition });
  }

  get state(): unknown {
    return popState.of(this).state;
  }

  get hasUAVisualTransition(): boolean {
    return popState.of(this).hasUAVisualTransition;
  }
}

const hashChange = family<{ oldURL: string; newURL: string }>("oldURL");

export class HashChangeEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { oldURL?: string; newURL?: string } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("HashChangeEvent", 1, 0);
    super(type, init);
    hashChange.init(this, {
      oldURL: init.oldURL ?? "",
      newURL: init.newURL ?? "",
    });
  }

  get oldURL(): string {
    return hashChange.of(this).oldURL;
  }

  get newURL(): string {
    return hashChange.of(this).newURL;
  }
}

const mediaQuery = family<{ mediaText: string; isMatching: boolean }>(
  "mediaText",
);

export class MediaQueryListEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { media?: string; matches?: boolean } = {},
  ) {
    if (arguments.length === 0)
      throw missingArguments("MediaQueryListEvent", 1, 0);
    super(type, init);
    mediaQuery.init(this, {
      mediaText: init.media ?? "",
      isMatching: init.matches ?? false,
    });
  }

  get media(): string {
    return mediaQuery.of(this).mediaText;
  }

  get matches(): boolean {
    return mediaQuery.of(this).isMatching;
  }
}

const pageTransition = family<{ persisted: boolean }>("persisted");

export class PageTransitionEvent extends Event {
  constructor(type: string, init: EventInit & { persisted?: boolean } = {}) {
    if (arguments.length === 0)
      throw missingArguments("PageTransitionEvent", 1, 0);
    super(type, init);
    pageTransition.init(this, { persisted: init.persisted ?? false });
  }

  get persisted(): boolean {
    return pageTransition.of(this).persisted;
  }
}

const errorEvent = family<{
  message: string;
  filename: string;
  lineno: number;
  colno: number;
  error: unknown;
}>("lineno");

export class ErrorEvent extends Event {
  constructor(
    type: string,
    init: EventInit & {
      message?: string;
      filename?: string;
      lineno?: number;
      colno?: number;
      error?: unknown;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("ErrorEvent", 1, 0);
    super(type, init);
    errorEvent.init(this, {
      message: init.message ?? "",
      filename: init.filename ?? "",
      lineno: init.lineno ?? 0,
      colno: init.colno ?? 0,
      error: init.error,
    });
  }

  get message(): string {
    return errorEvent.of(this).message;
  }

  get filename(): string {
    return errorEvent.of(this).filename;
  }

  get lineno(): number {
    return errorEvent.of(this).lineno;
  }

  get colno(): number {
    return errorEvent.of(this).colno;
  }

  get error(): unknown {
    return errorEvent.of(this).error;
  }
}

type Mappings = ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>;

const evaluatedSources = new Map<string, { url: string; mappings: Mappings }>();

export function registerSource(
  evaluatedAs: string,
  url: string,
  mappings: Mappings,
): void {
  evaluatedSources.set(evaluatedAs, { url, mappings });
}

function original(
  mappings: Mappings,
  line: number,
  column: number,
): [number, number] {
  let best: ReadonlyArray<number> | null = null;
  const segments = mappings[line - 1] ?? [];
  for (const segment of segments) {
    if ((segment[0] ?? 0) > column - 1) break;
    if (segment.length >= 4) best = segment;
  }
  const [generated = 0, , fromLine = line - 1, fromColumn = 0, name] =
    best ?? [];
  if (best == null) return [line, column];
  return [fromLine + 1, fromColumn + (name == null ? column - generated : 1)];
}

const mutedScripts = new Set<string>();

export class MutedError extends Error {}

export function muteScript(url: string): void {
  mutedScripts.add(url);
}

function isMuted(error: unknown, filename: string | undefined): boolean {
  return (
    error instanceof MutedError ||
    (filename != null && mutedScripts.has(filename))
  );
}

export function uncaughtEvent(error: unknown, fallback: string): ErrorEvent {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  const found = /((?:blob:)?(?:https?|file):\/\/[^\s()]+?):(\d+):(\d+)/.exec(
    stack,
  );
  let at = found?.index ?? stack.length;
  let [, filename, line, column] = found ?? [];
  const keys = evaluatedSources.keys();
  for (const key of keys) {
    const index = stack.indexOf(`${key}:`);
    const rest =
      index !== -1 && index < at
        ? /^:(\d+):(\d+)/.exec(stack.slice(index + key.length))
        : null;
    if (rest == null) continue;
    at = index;
    [filename, line, column] = [key, rest[1], rest[2]];
  }
  if (isMuted(error, filename))
    return new ErrorEvent("error", {
      cancelable: true,
      message: "Script error.",
      error: null,
    });
  const source = evaluatedSources.get(filename ?? "");
  const [lineno, colno] =
    source == null
      ? [Number(line ?? 0), Number(column ?? 0)]
      : original(source.mappings, Number(line), Number(column));
  return new ErrorEvent("error", {
    cancelable: true,
    message: `Uncaught ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
    filename: source?.url ?? filename ?? fallback,
    lineno,
    colno,
    error,
  });
}

const message = family<{
  data: unknown;
  origin: string;
  lastEventId: string;
  source: unknown;
  ports: ReadonlyArray<unknown>;
}>("lastEventId");

const messagePorts = new WeakSet<object>();

export function registerMessagePort(port: object): void {
  messagePorts.add(port);
}

export class MessageEvent<T = unknown> extends Event {
  constructor(
    type: string,
    init: EventInit & {
      data?: T;
      origin?: string;
      lastEventId?: string;
      source?: unknown;
      ports?: Iterable<unknown>;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("MessageEvent", 1, 0);
    super(type, init);
    message.init(this, {
      data: init.data,
      origin: init.origin ?? "",
      lastEventId: init.lastEventId ?? "",
      source: init.source ?? null,
      ports: Object.freeze([...(init.ports ?? [])]),
    });
  }

  get data(): T {
    return message.of(this).data as T;
  }

  get origin(): string {
    return message.of(this).origin;
  }

  get lastEventId(): string {
    return message.of(this).lastEventId;
  }

  get source(): unknown {
    return message.of(this).source;
  }

  get ports(): ReadonlyArray<unknown> {
    return message.of(this).ports;
  }

  get userActivation(): null {
    message.of(this);
    return null;
  }

  initMessageEvent(...args: Array<unknown>): void {
    message.of(this);
    const context = "Failed to execute 'initMessageEvent' on 'MessageEvent': ";
    const [data = null, origin, lastEventId, source = null, ports = []] =
      args.slice(3);
    if (source != null && !(source instanceof EventTarget))
      throw new TypeError(
        `${context}parameter 7 is not of type 'EventTarget'.`,
      );
    if (
      typeof ports !== "object" ||
      ports == null ||
      typeof Reflect.get(ports, Symbol.iterator) !== "function"
    )
      throw new TypeError(
        `${context}The provided value cannot be converted to a sequence.`,
      );
    const list = [...(ports as Iterable<unknown>)];
    if (
      list.some(
        (port) =>
          !(typeof port === "object" && port != null && messagePorts.has(port)),
      )
    )
      throw new TypeError(
        `${context}Failed to convert value to 'MessagePort'.`,
      );
    const slot = reinitialized(
      this,
      message.of,
      "MessageEvent",
      "initMessageEvent",
      args,
    );
    if (slot == null) return;
    Object.assign(slot, {
      data,
      origin: origin === undefined ? "" : String(origin),
      lastEventId: lastEventId === undefined ? "" : String(lastEventId),
      source,
      ports: Object.freeze(list),
    });
  }
}

const LEGACY = Symbol("legacy");

const text = family<{ textData: string }>("textData");

export class TextEvent extends UIEvent {
  constructor(token?: symbol) {
    if (token !== LEGACY)
      throw new TypeError(
        "Failed to construct 'TextEvent': Illegal constructor",
      );
    super("");
    text.init(this, { textData: "" });
  }

  get data(): string {
    return text.of(this).textData;
  }

  initTextEvent(...args: Array<unknown>): void {
    text.of(this);
    const [view = null, data] = args.slice(3);
    if (view != null && view !== globalThis)
      throw new TypeError(
        "Failed to execute 'initTextEvent' on 'TextEvent': parameter 4 is not of type 'Window'.",
      );
    const slot = reinitialized(
      this,
      text.of,
      "TextEvent",
      "initTextEvent",
      args,
    );
    if (slot == null) return;
    Object.assign(slot, { view, detail: 0, textData: String(data) });
  }
}

const beforeUnload = family<{ returnValue: string }>("returnValue");

export class BeforeUnloadEvent extends Event {
  constructor(token?: symbol) {
    if (token !== LEGACY)
      throw new TypeError(
        "Failed to construct 'BeforeUnloadEvent': Illegal constructor",
      );
    super("");
    beforeUnload.init(this, { returnValue: "" });
  }
}

Object.defineProperty(BeforeUnloadEvent.prototype, "returnValue", {
  get(this: object): string {
    return beforeUnload.of(this).returnValue;
  },
  set(this: object, value: unknown) {
    beforeUnload.of(this).returnValue = String(value);
  },
  configurable: true,
});

export function legacyEvent(type: unknown): Event | null {
  if (type === TextEvent) return new TextEvent(LEGACY);
  if (type === BeforeUnloadEvent) return new BeforeUnloadEvent(LEGACY);
  return null;
}

export function beforeUnloadEvent(): BeforeUnloadEvent {
  const event = new BeforeUnloadEvent(LEGACY);
  event.initEvent("beforeunload", false, true);
  return event;
}

const close = family<{ code: number; reason: string; wasClean: boolean }>(
  "wasClean",
);

export class CloseEvent extends Event {
  constructor(
    type: string,
    init: EventInit & {
      code?: number;
      reason?: string;
      wasClean?: boolean;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("CloseEvent", 1, 0);
    super(type, init);
    close.init(this, {
      code: init.code ?? 0,
      reason: init.reason ?? "",
      wasClean: init.wasClean ?? false,
    });
  }

  get wasClean(): boolean {
    return close.of(this).wasClean;
  }

  get code(): number {
    return close.of(this).code;
  }

  get reason(): string {
    return close.of(this).reason;
  }
}

const progress = family<{
  lengthComputable: boolean;
  loaded: number;
  total: number;
}>("lengthComputable");

export class ProgressEvent extends Event {
  constructor(
    type: string,
    init: EventInit & {
      lengthComputable?: boolean;
      loaded?: number;
      total?: number;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("ProgressEvent", 1, 0);
    super(type, init);
    progress.init(this, {
      lengthComputable: init.lengthComputable ?? false,
      loaded: init.loaded ?? 0,
      total: init.total ?? 0,
    });
  }

  get lengthComputable(): boolean {
    return progress.of(this).lengthComputable;
  }

  get loaded(): number {
    return progress.of(this).loaded;
  }

  get total(): number {
    return progress.of(this).total;
  }
}

const rejection = family<{ promise: Promise<unknown>; reason: unknown }>(
  "promise",
);

export const promiseHost: { isPromise: ((value: unknown) => boolean) | null } =
  { isPromise: null };

function isPromise(value: unknown): value is Promise<unknown> {
  const internal = Reflect.get(globalThis, "HermesInternal") as
    | { isPromise?: (value: unknown) => boolean }
    | undefined;
  const check = promiseHost.isPromise ?? internal?.isPromise;
  return check == null ? value instanceof Promise : check(value);
}

export class PromiseRejectionEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { promise: unknown; reason?: unknown },
  ) {
    if (arguments.length < 2)
      throw missingArguments("PromiseRejectionEvent", 2, arguments.length);
    if (typeof init !== "object" && typeof init !== "function")
      throw new TypeError(
        "Failed to construct 'PromiseRejectionEvent': The provided value is not of type 'PromiseRejectionEventInit'.",
      );
    if ((init as Partial<typeof init> | null)?.promise === undefined)
      throw new TypeError(
        "Failed to construct 'PromiseRejectionEvent': Failed to read the 'promise' property from 'PromiseRejectionEventInit': Required member is undefined.",
      );
    super(type, init);
    rejection.init(this, {
      promise: isPromise(init.promise)
        ? init.promise
        : Promise.resolve(init.promise),
      reason: init.reason,
    });
  }

  get promise(): Promise<unknown> {
    return rejection.of(this).promise;
  }

  get reason(): unknown {
    return rejection.of(this).reason;
  }
}

for (const type of [
  CustomEvent,
  ErrorEvent,
  MessageEvent,
  CloseEvent,
  ProgressEvent,
  PromiseRejectionEvent,
])
  idl(type);

type SignalSlot = {
  aborted: boolean;
  reason: unknown;
  algorithms: Set<() => void>;
  sources: Set<AbortSignal>;
  dependents: Set<AbortSignal>;
  isDependent: boolean;
};

const signals = slotted<SignalSlot>();
const SIGNAL = Symbol("AbortSignal");

function dependentSignal<T extends AbortSignal>(
  sources: Iterable<AbortSignal>,
  result: T,
): T {
  const slot = signals.slot(result);
  const list = [...sources];
  for (const signal of list) {
    const source = signals.slot(signal);
    if (!source.aborted) continue;
    slot.aborted = true;
    slot.reason = source.reason;
    return result;
  }
  slot.isDependent = true;
  for (const signal of list) {
    const source = signals.slot(signal);
    const parents = source.isDependent ? source.sources : [signal];
    for (const parent of parents) {
      slot.sources.add(parent);
      signals.slot(parent).dependents.add(result);
    }
  }
  return result;
}

function runAbortSteps(signal: AbortSignal): void {
  const { algorithms } = signals.slot(signal);
  const pending = [...algorithms];
  algorithms.clear();
  for (const algorithm of pending) algorithm();
  const event = new Event("abort");
  trust(event);
  signal.dispatchEvent(event);
}

export function signalAbort(signal: AbortSignal, reason: unknown): void {
  const slot = signals.slot(signal);
  if (slot.aborted) return;
  slot.aborted = true;
  slot.reason =
    reason ??
    new DOMException("signal is aborted without reason", "AbortError");
  const dependents: Array<AbortSignal> = [];
  for (const dependent of slot.dependents) {
    const other = signals.slot(dependent);
    if (other.aborted) continue;
    other.aborted = true;
    other.reason = slot.reason;
    dependents.push(dependent);
  }
  runAbortSteps(signal);
  for (const dependent of dependents) runAbortSteps(dependent);
}

export function onAbort(
  signal: AbortSignal,
  algorithm: () => void,
): () => void {
  const { algorithms } = signals.slot(signal);
  algorithms.add(algorithm);
  return () => {
    algorithms.delete(algorithm);
  };
}

export class AbortSignal extends EventTarget {
  static abort(reason?: unknown): AbortSignal {
    const controller = new AbortController();
    controller.abort(reason);
    return controller.signal;
  }

  static timeout(milliseconds: number): AbortSignal {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(new DOMException("signal timed out", "TimeoutError"));
    }, milliseconds);
    return controller.signal;
  }

  static any(signals: Iterable<AbortSignal>): AbortSignal {
    return dependentSignal(signals, new AbortSignal(SIGNAL));
  }

  declare onabort: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== SIGNAL) throw new TypeError("Illegal constructor");
    signals.slots.set(this, {
      aborted: false,
      reason: undefined,
      algorithms: new Set(),
      sources: new Set(),
      dependents: new Set(),
      isDependent: false,
    });
  }

  get aborted(): boolean {
    return signals.slot(this).aborted;
  }

  get reason(): unknown {
    return signals.slot(this).reason;
  }

  throwIfAborted(): void {
    const { aborted, reason } = signals.slot(this);
    if (aborted) throw reason;
  }
}

withEventHandlers(AbortSignal, ["abort"]);
const controllers = slotted<AbortSignal>();

export class AbortController {
  constructor() {
    controllers.slots.set(this, new AbortSignal(SIGNAL));
  }

  get signal(): AbortSignal {
    return controllers.slot(this);
  }

  abort(reason?: unknown): void {
    signalAbort(controllers.slot(this), reason);
  }
}

idl(AbortSignal);
idl(AbortController);

export type TaskPriority = "user-blocking" | "user-visible" | "background";

const TASK_PRIORITIES = new Set<unknown>([
  "user-blocking",
  "user-visible",
  "background",
]);

export function taskPriority(value: unknown, context: string): TaskPriority {
  const text = String(value);
  if (TASK_PRIORITIES.has(text)) return text as TaskPriority;
  throw new TypeError(
    `${context}The provided value '${text}' is not a valid enum value of type TaskPriority.`,
  );
}

const priorities = family<{ previousPriority: TaskPriority }>(
  "previousPriority",
);

export class TaskPriorityChangeEvent extends Event {
  constructor(type: string, init: EventInit & { previousPriority: string }) {
    if (arguments.length < 2)
      throw missingArguments("TaskPriorityChangeEvent", 2, arguments.length);
    const context =
      "Failed to construct 'TaskPriorityChangeEvent': Failed to read the 'previousPriority' property from 'TaskPriorityChangeEventInit': ";
    if ((init as Partial<typeof init> | null)?.previousPriority === undefined)
      throw new TypeError(`${context}Required member is undefined.`);
    const previousPriority = taskPriority(init.previousPriority, context);
    super(type, init);
    priorities.init(this, { previousPriority });
  }

  get previousPriority(): TaskPriority {
    return priorities.of(this).previousPriority;
  }
}

idl(TaskPriorityChangeEvent);

const taskSignals = slotted<{
  priority: TaskPriority;
  isChanging: boolean;
  source: TaskSignal | null;
  dependents: Array<TaskSignal>;
}>();

export class TaskSignal extends AbortSignal {
  static override any(
    signals: Iterable<AbortSignal>,
    init: { priority?: string | TaskSignal } = {},
  ): TaskSignal {
    if (arguments.length === 0)
      throw missingArguments("TaskSignal", 1, 0, "any");
    const { priority = "user-visible" } = init;
    const isSignal = isTaskSignal(priority);
    const fixed = isSignal
      ? null
      : taskPriority(
          priority,
          "Failed to execute 'any' on 'TaskSignal': Failed to read the 'priority' property from 'TaskSignalAnyInit': ",
        );
    const result = dependentSignal(signals, new TaskSignal(SIGNAL));
    const slot = taskSignals.slot(result);
    if (isSignal) {
      const source = taskSignals.slot(priority).source ?? priority;
      const sourceSlot = taskSignals.slot(source);
      slot.priority = sourceSlot.priority;
      slot.source = source;
      sourceSlot.dependents.push(result);
    } else if (fixed != null) slot.priority = fixed;
    return result;
  }

  declare onprioritychange: ((event: Event) => void) | null;

  constructor(token?: symbol, priority: TaskPriority = "user-visible") {
    super(token);
    taskSignals.slots.set(this, {
      priority,
      isChanging: false,
      source: null,
      dependents: [],
    });
  }

  get priority(): TaskPriority {
    return taskSignals.slot(this).priority;
  }
}

function isTaskSignal(value: unknown): value is TaskSignal {
  return value instanceof TaskSignal;
}

withEventHandlers(TaskSignal, ["prioritychange"]);
idl(TaskSignal);

function changePriority(signal: TaskSignal, priority: TaskPriority): void {
  const slot = taskSignals.slot(signal);
  if (slot.priority === priority) return;
  slot.isChanging = true;
  const previousPriority = slot.priority;
  slot.priority = priority;
  try {
    const event = new TaskPriorityChangeEvent("prioritychange", {
      previousPriority,
    });
    trust(event);
    signal.dispatchEvent(event);
    for (const dependent of slot.dependents)
      changePriority(dependent, priority);
  } finally {
    slot.isChanging = false;
  }
}

export class TaskController extends AbortController {
  constructor(init: { priority?: string } = {}) {
    const priority = taskPriority(
      init.priority ?? "user-visible",
      "Failed to construct 'TaskController': Failed to read the 'priority' property from 'TaskControllerInit': ",
    );
    super();
    controllers.slots.set(this, new TaskSignal(SIGNAL, priority));
  }

  setPriority(priority: string): void {
    if (arguments.length === 0)
      throw missingArguments("TaskController", 1, 0, "setPriority");
    const method = "Failed to execute 'setPriority' on 'TaskController': ";
    const next = taskPriority(priority, method);
    const signal = controllers.slot(this) as TaskSignal;
    if (taskSignals.slot(signal).isChanging)
      throw new DOMException(
        `${method}Cannot change priority when a prioritychange event is in progress.`,
        "NotAllowedError",
      );
    changePriority(signal, next);
  }
}

idl(TaskController);
