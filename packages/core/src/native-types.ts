type Invoke = (fn: string, args: Array<unknown>) => unknown;
type Slot = { invoke: Invoke | null };

const SLOT = Symbol("slot");

export function createRef<Methods extends object>(name: string): Methods {
  const slot: Slot = { invoke: null };
  return new Proxy({} as Methods, {
    get(_, key) {
      if (key === SLOT) return slot;
      if (typeof key !== "string" || key === "then") return;
      return (...args: Array<unknown>) => {
        if (slot.invoke == null)
          throw new Error(`the ${name} view isn't mounted`);
        return slot.invoke(key, args);
      };
    },
  });
}

export function bindRef(ref: object | undefined, invoke: Invoke | null): void {
  if (ref == null) return;
  const slot = Reflect.get(ref, SLOT) as Slot | undefined;
  if (slot != null) slot.invoke = invoke;
}

export type MenuEntry =
  | { kind: "section"; title?: string | undefined; children: Array<MenuEntry> }
  | {
      kind: "item" | "checkbox" | "radio";
      id: string;
      title: string;
      disabled?: boolean;
      destructive?: boolean;
      checked?: boolean;
      shortcut?: string;
      icon?: Element;
    }
  | {
      kind: "submenu";
      id: string;
      title: string;
      disabled?: boolean;
      icon?: Element;
      children: Array<MenuEntry>;
    };
