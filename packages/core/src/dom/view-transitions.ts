import type { EventInit } from "#web/events";
import {
  document,
  flush,
  nativeHost,
  slots,
  SNDocument,
  SNElement,
} from "#renderer";
import { DOMException, Event, missingArguments } from "#web/events";
import type { NavigationActivation } from "./navigation.ts";
import { holdFrames, unheldFrame } from "./frame-hold.ts";

const TOKEN = Symbol("ViewTransition");
const UPDATE_TIMEOUT = 4000;

type Phase = "pending" | "updated" | "done";

type TransitionState = {
  root: SNElement;
  scope: SNDocument | SNElement;
  types: ViewTransitionTypeSet;
  phase: Phase;
  ready: Promise<void>;
  finished: Promise<void>;
  updateCallbackDone: Promise<void>;
  resolveReady: () => void;
  rejectReady: (reason: unknown) => void;
  resolveFinished: () => void;
  rejectFinished: (reason: unknown) => void;
  resolveUpdate: () => void;
  rejectUpdate: (reason: unknown) => void;
  waits: Array<Promise<unknown>>;
  isSkipped: boolean;
  isCaptured: boolean;
  isHolding: boolean;
  image: string | null;
};

type Shot = {
  id: number;
  image: string;
  exclude: Array<number>;
  viewport: boolean;
};

function coreCall(root: SNElement, body: Record<string, unknown>): unknown {
  const host = nativeHost();
  if (host?.animations == null) return null;
  flush();
  return JSON.parse(
    host.animations(JSON.stringify({ ...body, scope: slots(root).nodeId })),
  ) as unknown;
}

function transitionCall(
  state: TransitionState,
  body: Record<string, unknown>,
): unknown {
  return coreCall(state.root, body);
}

function hold(state: TransitionState, isHolding: boolean): void {
  if (state.isHolding === isHolding) return;
  state.isHolding = isHolding;
  holdFrames(isHolding);
}

function duplicate(result: unknown): DOMException | null {
  if (result == null || typeof result !== "object" || Array.isArray(result))
    return null;
  const name = (result as { error?: string }).error;
  return name == null
    ? null
    : new DOMException(
        `Unexpected duplicate view-transition-name: ${name}`,
        "InvalidStateError",
      );
}

function shoot(state: TransitionState, result: unknown, isLive: boolean): void {
  if (!Array.isArray(result)) return;
  const host = nativeHost();
  for (const shot of result as Array<Shot>) {
    state.image ??= shot.image.slice(0, shot.image.indexOf("/") + 1);
    host?.snapshot?.(JSON.stringify({ op: "capture", ...shot, live: isLive }));
  }
}

function release(state: TransitionState): void {
  hold(state, false);
  if (!state.isCaptured) return;
  state.isCaptured = false;
  transitionCall(state, { op: "transitionEnd" });
  if (state.image != null)
    nativeHost()?.snapshot?.(
      JSON.stringify({ op: "release", image: state.image }),
    );
}

const transitions = new WeakMap<object, TransitionState>();
const active = new WeakMap<object, ViewTransition>();
const typeSets = new WeakMap<object, Set<string>>();

function setOf(target: object): Set<string> {
  const found = typeSets.get(target);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

class ViewTransitionTypeSet {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    typeSets.set(this, new Set());
  }

  get size(): number {
    return setOf(this).size;
  }

  has(value: string): boolean {
    return setOf(this).has(value);
  }

  add(value: string): this {
    setOf(this).add(value);
    return this;
  }

  delete(value: string): boolean {
    return setOf(this).delete(value);
  }

  clear(): void {
    setOf(this).clear();
  }

  entries(): SetIterator<[string, string]> {
    return setOf(this).entries();
  }

  keys(): SetIterator<string> {
    return setOf(this).values();
  }

  values(): SetIterator<string> {
    return setOf(this).values();
  }

  forEach(
    callback: (value: string, key: string, set: ViewTransitionTypeSet) => void,
    thisArgument?: unknown,
  ): void {
    for (const value of setOf(this))
      Reflect.apply(callback, thisArgument, [value, value, this]);
  }

  [Symbol.iterator](): SetIterator<string> {
    return setOf(this).values();
  }
}

function stateOf(transition: object): TransitionState {
  const found = transitions.get(transition);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

class ViewTransition {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }

  get finished(): Promise<void> {
    return stateOf(this).finished;
  }

  get ready(): Promise<void> {
    return stateOf(this).ready;
  }

  get updateCallbackDone(): Promise<void> {
    return stateOf(this).updateCallbackDone;
  }

  get transitionRoot(): SNElement {
    return stateOf(this).root;
  }

  get types(): ViewTransitionTypeSet {
    return stateOf(this).types;
  }

  skipTransition(): void {
    skip(
      this,
      new DOMException(
        "Transition was skipped. skipTransition() called",
        "AbortError",
      ),
    );
  }

  waitUntil(...args: Array<unknown>): void {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'waitUntil' on 'ViewTransition': 1 argument required, but only 0 present.",
      );
    stateOf(this).waits.push(Promise.resolve(args[0]));
  }
}

function settle(transition: ViewTransition): void {
  const state = stateOf(transition);
  if (active.get(state.scope) === transition) active.delete(state.scope);
}

function skip(transition: ViewTransition, reason: unknown): void {
  const state = stateOf(transition);
  if (state.phase === "done" || state.isSkipped) return;
  state.isSkipped = true;
  state.rejectReady(reason);
  release(state);
  settle(transition);
  void finishAfterUpdate(state);
}

async function finishAfterUpdate(state: TransitionState): Promise<void> {
  try {
    await state.updateCallbackDone;
    state.phase = "done";
    state.resolveFinished();
  } catch (error) {
    state.phase = "done";
    state.rejectFinished(error);
  }
}

async function markHandled(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {}
}

function create(
  scope: SNDocument | SNElement,
  listed: Iterable<unknown>,
): ViewTransition {
  const previous = active.get(scope);
  if (previous != null)
    skip(
      previous,
      new DOMException(
        "Transition was aborted because of invalid state",
        "InvalidStateError",
      ),
    );
  const transition = new ViewTransition(TOKEN);
  const types = new ViewTransitionTypeSet(TOKEN);
  for (const type of listed) types.add(String(type));
  const ready = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const update = Promise.withResolvers<void>();
  void markHandled(ready.promise);
  transitions.set(transition, {
    root: scope instanceof SNDocument ? document.documentElement : scope,
    scope,
    types,
    phase: "pending",
    ready: ready.promise,
    finished: finished.promise,
    updateCallbackDone: update.promise,
    resolveReady: ready.resolve,
    rejectReady: ready.reject,
    resolveFinished: finished.resolve,
    rejectFinished: finished.reject,
    resolveUpdate: update.resolve,
    rejectUpdate: update.reject,
    waits: [],
    isSkipped: false,
    isCaptured: true,
    isHolding: false,
    image: null,
  });
  active.set(scope, transition);
  transitionCall(stateOf(transition), {
    op: "transitionBegin",
    types: [...types],
  });
  return transition;
}

function start(
  scope: SNDocument | SNElement,
  argument: unknown,
): ViewTransition {
  const options =
    typeof argument === "function"
      ? { update: argument, types: [] }
      : ((argument ?? {}) as { update?: unknown; types?: Iterable<unknown> });
  const transition = create(scope, options.types ?? []);
  const state = stateOf(transition);
  unheldFrame(() => {
    if (state.isCaptured && !state.isSkipped) {
      const result = transitionCall(state, { op: "transitionCapture" });
      const error = duplicate(result);
      if (error == null) {
        shoot(state, result, false);
        hold(state, true);
      } else {
        skip(transition, error);
      }
    }
    void runUpdate(transition, options.update);
  });
  return transition;
}

async function runUpdate(
  transition: ViewTransition,
  update: unknown,
): Promise<void> {
  const state = stateOf(transition);
  const timeout = setTimeout(() => {
    if (state.phase === "pending")
      skip(
        transition,
        new DOMException(
          "Transition was aborted because of timeout in DOM update. DOM update timed out",
          "TimeoutError",
        ),
      );
  }, UPDATE_TIMEOUT);
  try {
    if (typeof update === "function")
      await Reflect.apply(update, undefined, []);
  } catch (error) {
    state.rejectUpdate(error);
    skip(transition, error);
    return;
  } finally {
    clearTimeout(timeout);
  }
  state.phase = "updated";
  state.resolveUpdate();
  if (!state.isSkipped) animate(transition);
}

function animate(transition: ViewTransition): void {
  unheldFrame(() => {
    begin(transition);
  });
}

function begin(transition: ViewTransition): void {
  const state = stateOf(transition);
  if (state.isSkipped) return;
  if (state.isCaptured) {
    const result = transitionCall(state, { op: "transitionStart" });
    const error = duplicate(result);
    if (error != null) {
      skip(transition, error);
      return;
    }
    hold(state, false);
    shoot(state, result, true);
  }
  state.resolveReady();
  watch(transition);
}

type Carried = { image: string } & Record<string, unknown>;

function navigationTypes(): Array<string> | null {
  const rule = coreCall(document.documentElement, {
    op: "transitionNavigation",
  }) as { types: Array<string> } | null;
  return rule?.types ?? null;
}

export function outgoingTransition(): ViewTransition | null {
  const types = navigationTypes();
  return types == null ? null : create(document, types);
}

export function carryTransition(
  transition: ViewTransition | null,
): string | null {
  if (transition == null) return null;
  const state = stateOf(transition);
  if (state.isSkipped) return null;
  const result = transitionCall(state, { op: "transitionCapture" });
  const error = duplicate(result);
  if (error != null) {
    skip(transition, error);
    return null;
  }
  shoot(state, result, false);
  const carried = transitionCall(state, { op: "transitionExport" });
  state.isCaptured = false;
  settle(transition);
  return carried == null ? null : JSON.stringify(carried);
}

export function holdIncoming(text: string): void {
  const root = document.documentElement;
  coreCall(root, { op: "transitionBegin", types: [] });
  coreCall(root, { ...(JSON.parse(text) as Carried), op: "transitionImport" });
}

export function incomingTransition(text: string | null): ViewTransition | null {
  if (text == null) return null;
  const carried = JSON.parse(text) as Carried;
  const types = navigationTypes();
  if (types == null) {
    coreCall(document.documentElement, { op: "transitionEnd" });
    nativeHost()?.snapshot?.(
      JSON.stringify({ op: "release", image: carried.image }),
    );
    return null;
  }
  const transition = create(document, types);
  const state = stateOf(transition);
  transitionCall(state, { ...carried, op: "transitionImport" });
  state.image = carried.image;
  state.phase = "updated";
  state.resolveUpdate();
  return transition;
}

export function revealTransition(transition: ViewTransition | null): void {
  if (transition != null) begin(transition);
}

const swaps = new WeakMap<
  object,
  {
    activation: NavigationActivation | null;
    viewTransition: ViewTransition | null;
  }
>();

function swapOf(event: object): {
  activation: NavigationActivation | null;
  viewTransition: ViewTransition | null;
} {
  const found = swaps.get(event);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class PageSwapEvent extends Event {
  constructor(
    type: string,
    init: EventInit & {
      activation?: NavigationActivation | null;
      viewTransition?: ViewTransition | null;
    } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("PageSwapEvent", 1, 0);
    super(type, init);
    swaps.set(this, {
      activation: init.activation ?? null,
      viewTransition: init.viewTransition ?? null,
    });
  }

  get activation(): NavigationActivation | null {
    return swapOf(this).activation;
  }

  get viewTransition(): ViewTransition | null {
    return swapOf(this).viewTransition;
  }
}

const reveals = new WeakMap<object, ViewTransition | null>();

export class PageRevealEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { viewTransition?: ViewTransition | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("PageRevealEvent", 1, 0);
    super(type, init);
    reveals.set(this, init.viewTransition ?? null);
  }

  get viewTransition(): ViewTransition | null {
    const found = reveals.get(this);
    if (found === undefined) throw new TypeError("Illegal invocation");
    return found;
  }
}

function watch(transition: ViewTransition): void {
  unheldFrame(() => {
    const state = stateOf(transition);
    if (state.isSkipped || state.phase === "done") return;
    if (
      state.isCaptured &&
      transitionCall(state, { op: "transitionBusy" }) === true
    )
      watch(transition);
    else void finish(transition);
  });
}

async function finish(transition: ViewTransition): Promise<void> {
  const state = stateOf(transition);
  await Promise.allSettled(state.waits);
  if (state.phase === "done") return;
  state.phase = "done";
  release(state);
  settle(transition);
  state.resolveFinished();
}

function startViewTransition(
  this: SNDocument | SNElement,
  argument?: unknown,
): ViewTransition {
  return start(this, argument);
}

export function installViewTransitions(): void {
  const startMember = startViewTransition;
  Object.defineProperty(startMember, "length", { value: 0 });
  for (const prototype of [SNDocument.prototype, SNElement.prototype]) {
    Object.defineProperties(prototype, {
      startViewTransition: {
        configurable: true,
        enumerable: true,
        writable: true,
        value: startMember,
      },
      activeViewTransition: {
        configurable: true,
        enumerable: true,
        get(this: object): ViewTransition | null {
          return active.get(this) ?? null;
        },
      },
    });
  }
  for (const type of [ViewTransition, ViewTransitionTypeSet]) {
    for (const name of Object.getOwnPropertyNames(type.prototype))
      if (name !== "constructor")
        Object.defineProperty(type.prototype, name, { enumerable: true });
    Object.defineProperty(type.prototype, Symbol.toStringTag, {
      configurable: true,
      value: type.name,
    });
  }
}

export const viewTransitionGlobals = {
  ViewTransition,
  ViewTransitionTypeSet,
  PageSwapEvent,
  PageRevealEvent,
};
