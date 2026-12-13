import type { Event } from "./types.ts";

type Listener = (detail: unknown) => unknown;

export const LISTEN: unique symbol = Symbol("nativium.listen");

const observed = new WeakMap<
  object,
  Map<string, { listeners: Set<Listener>; stop: (() => void) | null }>
>();

function listen(target: object, type: string, listener: Listener): () => void {
  const native: unknown = Reflect.get(target, LISTEN);
  if (typeof native === "function")
    return (native as (type: string, listener: Listener) => () => void).call(
      target,
      type,
      listener,
    );
  let types = observed.get(target);
  if (types == null) {
    types = new Map();
    observed.set(target, types);
  }
  let entry = types.get(type);
  if (entry == null) {
    entry = { listeners: new Set(), stop: null };
    types.set(type, entry);
  }
  const current = entry;
  current.listeners.add(listener);
  const observe: unknown = Reflect.get(target, "observe");
  if (typeof observe === "function" && current.listeners.size === 1)
    current.stop = (
      observe as (type: string, emit: Listener) => () => void
    ).call(target, type, (detail) => {
      let result: unknown;
      for (const each of current.listeners) result = each(detail);
      return result;
    });
  return () => {
    if (!current.listeners.delete(listener) || current.listeners.size > 0)
      return;
    current.stop?.();
    current.stop = null;
  };
}

export abstract class NativeObject {
  on<Name extends keyof this & string>(
    type: Name,
    listener: this[Name] extends Event<infer Detail, infer Result>
      ? (detail: Detail) => Result
      : never,
  ): () => void {
    return listen(this, type, listener);
  }
}
