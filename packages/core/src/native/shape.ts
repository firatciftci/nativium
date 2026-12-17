import type { Descriptor } from "./types.ts";

export type ViewShape = {
  readonly props: ReadonlyArray<{ name: string; bindable: string | null }>;
  readonly events: ReadonlyArray<{ name: string; cancelable: boolean }>;
  readonly methods: ReadonlyArray<string>;
};

const shapes = new WeakMap<object, ViewShape>();

export function recordShape(view: object, descriptor?: Descriptor): void {
  if (descriptor?.view == null) return;
  const cancelable = new Set<string>();
  for (const slot of descriptor.slots)
    if (slot.k === "e" && slot.result.kind === "boolean")
      cancelable.add(slot.name);
  shapes.set(view, {
    props: descriptor.view.props,
    events: descriptor.view.events.map((name) => ({
      name,
      cancelable: cancelable.has(name),
    })),
    methods: descriptor.view.methods,
  });
}

export function viewShape(view: object): ViewShape | null {
  return shapes.get(view) ?? null;
}
