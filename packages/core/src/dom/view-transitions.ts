import { document, flush, nativeHost, SNDocument, SNElement } from "#renderer";
import { DOMException } from "#web/events";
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
};

type Shot = {
  id: number;
  image: string;
  exclude: Array<number>;
  viewport: boolean;
};

function transitionCall(body: Record<string, unknown>): unknown {
  const host = nativeHost();
  if (host?.animations == null) return null;
  flush();
  return JSON.parse(host.animations(JSON.stringify(body))) as unknown;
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

function shoot(result: unknown, isLive: boolean): void {
  const host = nativeHost();
  if (host?.snapshot == null || !Array.isArray(result)) return;
  for (const shot of result as Array<Shot>)
    host.snapshot(JSON.stringify({ op: "capture", ...shot, live: isLive }));
}

function release(state: TransitionState): void {
  holdFrames(false);
  if (!state.isCaptured) return;
  state.isCaptured = false;
  transitionCall({ op: "transitionEnd" });
  nativeHost()?.snapshot?.(JSON.stringify({ op: "release" }));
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

function start(
  scope: SNDocument | SNElement,
  argument: unknown,
): ViewTransition {
  const options =
    typeof argument === "function"
      ? { update: argument, types: [] }
      : ((argument ?? {}) as { update?: unknown; types?: Iterable<unknown> });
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
  const listed = options.types ?? [];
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
    isCaptured: false,
  });
  active.set(scope, transition);
  const state = stateOf(transition);
  if (scope instanceof SNDocument) {
    transitionCall({ op: "transitionBegin", types: [...types] });
    state.isCaptured = true;
  }
  unheldFrame(() => {
    if (state.isCaptured && !state.isSkipped) {
      const result = transitionCall({ op: "transitionCapture" });
      const error = duplicate(result);
      if (error == null) {
        shoot(result, false);
        holdFrames(true);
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
  const state = stateOf(transition);
  unheldFrame(() => {
    if (state.isSkipped) return;
    if (state.isCaptured) {
      const result = transitionCall({ op: "transitionStart" });
      const error = duplicate(result);
      if (error != null) {
        skip(transition, error);
        return;
      }
      holdFrames(false);
      shoot(result, true);
    }
    state.resolveReady();
    watch(transition);
  });
}

function watch(transition: ViewTransition): void {
  unheldFrame(() => {
    const state = stateOf(transition);
    if (state.isSkipped || state.phase === "done") return;
    if (state.isCaptured && transitionCall({ op: "transitionBusy" }) === true)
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

export const viewTransitionGlobals = { ViewTransition, ViewTransitionTypeSet };
