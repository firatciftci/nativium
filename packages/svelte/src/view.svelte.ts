import type {
  Bindable,
  MountedView,
  NativeView,
  ViewMethods,
  ViewOptions,
  ViewProps,
  ViewSpec,
} from "@nativium/core/native";
import type { Component } from "svelte";
import type { Attachment } from "svelte/attachments";
import type { HTMLAttributes } from "svelte/elements";
import { bindRef, createRef } from "@nativium/core/integration";
import { defineView as define } from "@nativium/core/native";
import { mount, unmount, untrack } from "svelte";

type Descriptor = { view: { props: Array<{ name: string }> } };
type Mount<Spec extends ViewSpec> = (
  ...args: Parameters<NativeView<Spec>["mount"]>
) => MountedView<Spec>;

export type ViewAttachment<Spec extends ViewSpec> = ((
  props: () => ViewProps<Spec>,
  ref?: ViewMethods<Spec>,
) => Attachment<HTMLElement>) & {
  ref: () => ViewMethods<Spec>;
  readonly supported: boolean;
};

export type ViewComponent<Spec extends ViewSpec> = Component<
  ViewProps<Spec> & Omit<HTMLAttributes<HTMLDivElement>, keyof ViewProps<Spec>>,
  ViewMethods<Spec>,
  {
    [Key in keyof Spec["props"]]-?: NonNullable<
      Spec["props"][Key]
    > extends Bindable<unknown, string>
      ? Key & string
      : never;
  }[keyof Spec["props"]]
>;

export type SvelteView<Spec extends ViewSpec> = {
  attach: ViewAttachment<Spec>;
  Component: ViewComponent<Spec>;
};

export type SvelteViewOptions<Spec extends ViewSpec> = Pick<
  ViewOptions<Spec>,
  "ios" | "android"
> & {
  web: () => Promise<{
    default: Component<ViewProps<Spec>, ViewMethods<Spec>>;
  }>;
};

function live<Props extends object>(props: () => Props): Props {
  return new Proxy({} as Props, {
    get: (_, key) => Reflect.get(props(), key),
    has: (_, key) => Reflect.has(props(), key),
    ownKeys: () => Reflect.ownKeys(props()),
    getOwnPropertyDescriptor: (_, key) => {
      const current = props();
      return Reflect.has(current, key)
        ? {
            enumerable: true,
            configurable: true,
            value: Reflect.get(current, key),
          }
        : undefined;
    },
  });
}

function mountOf<Spec extends ViewSpec>(
  web: unknown,
): { default: Mount<Spec> } | undefined {
  if (typeof web !== "object" || web == null) return undefined;
  const component: unknown = Reflect.get(web, "default");
  if (typeof component !== "function") return undefined;
  return {
    default: (target, props) => {
      let current = $state.raw(props);
      const instance = mount(
        component as Component<ViewProps<Spec>, ViewMethods<Spec>>,
        { target, props: live(() => current) },
      );
      return {
        methods: instance,
        update: (next) => {
          current = next;
        },
        close: () => {
          void unmount(instance);
        },
      };
    },
  };
}

function webOf<Spec extends ViewSpec>(web: unknown): unknown {
  return typeof web === "function"
    ? async () => mountOf<Spec>(await (web as () => Promise<unknown>)())
    : mountOf<Spec>(web);
}

export function connectView({
  default: component,
  connect$,
}: {
  default: unknown;
  connect$: (attach: unknown) => void;
}) {
  return <Spec extends ViewSpec>(
    name: string,
    options: SvelteViewOptions<Spec>,
    descriptor: Descriptor,
  ): SvelteView<Spec> => {
    const view = Reflect.apply(define, null, [
      name,
      { web: webOf<Spec>(options.web) },
      descriptor,
    ]) as NativeView<Spec>;
    const show =
      (
        props: () => ViewProps<Spec>,
        ref?: ViewMethods<Spec>,
      ): Attachment<HTMLElement> =>
      (element) => {
        const mounted = untrack(() => view.mount(element, props()));
        if (mounted == null) return;
        bindRef(ref, (fn, args) =>
          Reflect.apply(
            Reflect.get(mounted.methods, fn) as (
              ...each: Array<unknown>
            ) => unknown,
            mounted.methods,
            args,
          ),
        );
        $effect(() => {
          const next = props();
          for (const { name: prop } of descriptor.view.props)
            Reflect.get(next, prop);
          untrack(() => {
            mounted.update(next);
          });
        });
        return () => {
          bindRef(ref, null);
          mounted.close();
        };
      };
    const attach = Object.assign(show, {
      ref: () => createRef<ViewMethods<Spec>>(name),
      supported: false,
    });
    Object.defineProperty(attach, "supported", { get: () => view.supported });
    connect$(attach);
    return { attach, Component: component as ViewComponent<Spec> };
  };
}
