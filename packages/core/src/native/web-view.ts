import { bindRef, createRef } from "#native-types";
import type {
  Descriptor,
  MountedView,
  NativeView,
  SlotDescriptor,
  ViewSpec,
} from "./types.ts";
import { callChecked, convertArguments } from "./validate.ts";

type Mount<Spec extends ViewSpec> = (
  ...args: Parameters<NativeView<Spec>["mount"]>
) => MountedView<Spec>;

function mountOf<Spec extends ViewSpec>(web: unknown): Mount<Spec> | null {
  if (typeof web !== "object" || web == null) return null;
  const found: unknown = Reflect.get(web, "default");
  return typeof found === "function" ? (found as Mount<Spec>) : null;
}

export function webView<Spec extends ViewSpec>(
  name: string,
  web: unknown,
  descriptor?: Descriptor,
): Mount<Spec> {
  const slotOf = (member: string | undefined): SlotDescriptor | undefined =>
    descriptor?.slots.find(
      (slot) =>
        (slot.k === "c" || slot.k === "f") &&
        slot.owner === descriptor.view?.instance &&
        slot.name === member,
    );
  const convert = (
    slot: SlotDescriptor | undefined,
    args: Array<unknown>,
  ): Array<unknown> =>
    descriptor == null || slot == null
      ? args
      : convertArguments(descriptor, slot, args);
  const construct = slotOf(descriptor?.view?.instance);
  const update = slotOf("update");
  let implementation = mountOf<Spec>(web);
  let loading: Promise<void> | null = null;
  const load = async (): Promise<void> => {
    if (typeof web === "function")
      implementation = mountOf(await (web as () => Promise<unknown>)());
  };
  return (element, props) => {
    convert(construct, [0, props]);
    const methods = createRef<MountedView<Spec>["methods"]>(name);
    let current = props;
    let mounted: MountedView<Spec> | null = null;
    let isClosed = false;
    const start = (): void => {
      if (isClosed || implementation == null) return;
      const view = implementation(element, current);
      mounted = view;
      bindRef(methods, (fn, args) => {
        const method: unknown = Reflect.get(view.methods, fn);
        if (typeof method !== "function")
          throw new TypeError(
            `${name}'s web implementation doesn't provide ${fn}`,
          );
        const slot = slotOf(fn);
        return callChecked(
          slot?.k === "f" && slot.async,
          () => convert(slot, args),
          (given) => Reflect.apply(method, view.methods, given) as unknown,
        );
      });
    };
    if (implementation == null) void (loading ??= load()).then(start);
    else start();
    return {
      methods,
      update: (next) => {
        convert(update, [0, next]);
        current = next;
        mounted?.update(next);
      },
      close: () => {
        isClosed = true;
        bindRef(methods, null);
        mounted?.close();
      },
    };
  };
}
