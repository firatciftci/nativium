import { nodeIdOf, SURFACE_ATTRIBUTE, VIEW_ATTRIBUTE } from "#native-bridge";
import { flush, setNaturalSize } from "#renderer";
import type {
  Descriptor,
  MountedView,
  NativeView,
  ViewOptions,
  ViewProps,
  ViewSpec,
} from "./types.ts";
import { ModuleState } from "./module.ts";
import { recordShape } from "./shape.ts";
import { webView } from "./web-view.ts";
import { nodes } from "./wire.ts";

nodes.id = (value) => nodeIdOf(value as object | null);

type Props = Record<string, unknown>;
type Size = { width: number; height: number };
type Mount = (element: object, props: object) => object | null;
type Instance = {
  update: (changed: number, props: Props) => void;
  close: () => void;
  on: (type: string, listener: (detail: unknown) => unknown) => () => void;
};

const mounts = new WeakMap<object, Mount>();

function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Date && right instanceof Date)
    return left.getTime() === right.getTime();
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left == null ||
    right == null ||
    Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)
  )
    return false;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((item, index) => isSame(item, right[index]))
    );
  if (Object.getPrototypeOf(left) !== Object.prototype) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => isSame(Reflect.get(left, key), Reflect.get(right, key)))
  );
}

export function defineView<Spec extends ViewSpec>(
  name: string,
  options?: ViewOptions<Spec>,
): NativeView<Spec>;
export function defineView<Spec extends ViewSpec>(
  name: string,
  options: ViewOptions<Spec> = {},
  descriptor?: Descriptor,
): NativeView<Spec> {
  if (descriptor?.view == null)
    throw new Error(
      `defineView("${name}") must be called in a *.native.ts file, which the Nativium Vite plugin compiles`,
    );
  const { view } = descriptor;
  let Native: (new (node: number, props: Props) => Instance) | null = null;
  const module = new ModuleState(
    {
      ...descriptor,
      define: (_, value) => {
        Native = value as new (node: number, props: Props) => Instance;
      },
    },
    {},
    options.web,
  );
  module.define(view.instance);
  const web = webView<Spec>(name, options.web, descriptor);
  const pick = (props: object): Props => {
    const out: Props = {};
    for (const prop of view.props)
      out[prop.name] = Reflect.get(props, prop.name);
    return out;
  };
  const surfaces = view.props
    .filter((prop) => prop.surface === true)
    .map((prop) => prop.name);
  const mark = (previous: Props, next: Props): void => {
    let isMarked = false;
    for (const name of surfaces) {
      const before = previous[name];
      const after = next[name];
      if (before === after) continue;
      if (before instanceof Element) before.removeAttribute(SURFACE_ATTRIBUTE);
      if (after instanceof Element && !after.hasAttribute(SURFACE_ATTRIBUTE))
        after.setAttribute(SURFACE_ATTRIBUTE, "fill");
      isMarked = true;
    }
    if (isMarked) flush();
  };
  const changes = (previous: Props, next: Props): number => {
    let mask = 0;
    for (const [index, prop] of view.props.entries())
      if (!isSame(previous[prop.name], next[prop.name])) mask |= 1 << index;
    return mask;
  };
  const mount = (element: object, props: object): MountedView<Spec> | null => {
    if (Native == null || !module.supported || module.isWeb) return null;
    const node = nodeIdOf(element) ?? 0;
    let current = props;
    let sent = pick(props);
    let size: Size = { width: 0, height: 0 };
    const resize = (next: Size): void => {
      size = next;
      setNaturalSize(node, next.width, next.height);
    };
    const instance = new Native(node, sent);
    const stops = view.events.map((event) =>
      instance.on(event, (detail) => {
        const handler: unknown = Reflect.get(
          current,
          `on${event.toLowerCase()}`,
        );
        return typeof handler === "function"
          ? (handler as (detail: unknown) => unknown)(detail)
          : undefined;
      }),
    );
    stops.push(instance.on("resize", (next) => resize(next as Size)));
    mark({}, sent);
    instance.update(0, sent);
    resize(size);
    const methods: Record<string, unknown> = {};
    for (const method of view.methods)
      methods[method] = (...args: Array<unknown>): unknown =>
        Reflect.apply(
          Reflect.get(instance, method) as (...each: Array<unknown>) => unknown,
          instance,
          args,
        );
    return {
      methods: methods as MountedView<Spec>["methods"],
      update: (next) => {
        const plain = pick(next);
        const changed = changes(sent, plain);
        const previous = { current, sent };
        current = next;
        mark(sent, plain);
        sent = plain;
        if (changed === 0) return;
        try {
          instance.update(changed, plain);
        } catch (error) {
          ({ current, sent } = previous);
          mark(plain, sent);
          throw error;
        }
        resize(size);
      },
      close: () => {
        for (const stop of stops) stop();
        instance.close();
        mark(sent, {});
        resize({ width: 0, height: 0 });
      },
    };
  };
  const defined: NativeView<Spec> = {
    get supported() {
      return module.supported;
    },
    mount: (element, props) => {
      if (Native == null || !module.supported) {
        console.warn(
          `The app has no native view named ${name}. Add its Swift and Kotlin code and rebuild the app.`,
        );
        return null;
      }
      if (module.isWeb) return web(element, props);
      element.setAttribute(VIEW_ATTRIBUTE, name);
      let mounted: MountedView<Spec> | null;
      try {
        mounted = mount(element, props);
      } catch (error) {
        element.removeAttribute(VIEW_ATTRIBUTE);
        throw error;
      }
      if (mounted == null) return null;
      return {
        ...mounted,
        close: () => {
          mounted.close();
          element.removeAttribute(VIEW_ATTRIBUTE);
        },
      };
    },
  };
  mounts.set(defined, mount);
  recordShape(defined, descriptor);
  return defined;
}

export function mountView<Spec extends ViewSpec>(
  view: NativeView<Spec>,
  element: object,
  props: NoInfer<ViewProps<Spec>>,
): MountedView<Spec> | null {
  return (mounts.get(view)?.(element, props) ??
    null) as MountedView<Spec> | null;
}
