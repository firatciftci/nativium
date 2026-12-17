export type ContextState = "suspended" | "running" | "closed";

export type Route = (kind: number, a: number, b: number) => void;

export type ContextSlot = {
  id: number;
  isOffline: boolean;
  sampleRate: number;
  state: ContextState;
  routes: Map<number, Route>;
  keep: Set<object>;
  onSourceStart?: () => void;
  renderTime?: number;
};

export const TOKEN = Symbol("webaudio");

const contextSlots = new WeakMap<object, ContextSlot>();

export function registerContext(context: object, slot: ContextSlot): void {
  contextSlots.set(context, slot);
}

export function contextSlot(context: unknown): ContextSlot | undefined {
  return contextSlots.get(context as object);
}
