import type { ViewShape } from "@nativium/core/internal/view-shape";
import type {
  MountedView,
  ViewMethods,
  ViewProps,
  ViewSpec,
} from "@nativium/core/native";
import { viewShape } from "@nativium/core/internal/view-shape";
import { beforeFlush, platform } from "#platform";
import { adopt, Base, upgrade } from "./element.ts";

type Default = string | number | boolean | null;
type Value = Default | Element;

type AnyView = {
  readonly supported: boolean;
  readonly mount: (element: HTMLElement, props: never) => unknown;
};

type Constructor = {
  readonly view: AnyView;
  readonly props: Record<string, Default>;
  readonly presents: boolean;
};

const LABEL = "label";
const installed = new WeakSet<object>();
const pending = new Set<() => () => void>();
const rendering = { isActive: false };

beforeFlush(() => {
  if (rendering.isActive || pending.size === 0) return;
  rendering.isActive = true;
  try {
    while (pending.size > 0) {
      const renders = Array.from(pending, (decide) => decide());
      pending.clear();
      for (const render of renders) render();
    }
  } finally {
    rendering.isActive = false;
  }
});

function kebab(name: string): string {
  return name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function convert(
  fallback: string | number | boolean,
  attribute: string | null,
): Value {
  if (typeof fallback === "boolean") return attribute != null;
  if (attribute == null) return fallback;
  if (typeof fallback === "number") {
    const number = Number(attribute);
    return attribute.trim() === "" || Number.isNaN(number) ? fallback : number;
  }
  return attribute;
}

function textOf(root: Node, ids: string): string {
  if (!(root instanceof Document || root instanceof ShadowRoot)) return "";
  const parts: Array<string> = [];
  for (const id of ids.split(/\s+/)) {
    const found = id === "" ? null : root.querySelector(`#${CSS.escape(id)}`);
    if (found != null) parts.push(found.textContent.trim());
  }
  return parts.join(" ");
}

function install(target: Constructor & { prototype: object }): void {
  if (installed.has(target)) return;
  installed.add(target);
  for (const name of Object.keys(target.props)) {
    if (Object.hasOwn(target.prototype, name)) continue;
    Object.defineProperty(target.prototype, name, {
      configurable: true,
      enumerable: true,
      get(this: NativeElement<ViewSpec>): unknown {
        return this.getProp(name);
      },
      set(this: NativeElement<ViewSpec>, value: Value) {
        this.setProp(name, value);
      },
    });
  }
}

export abstract class NativeElement<Spec extends ViewSpec> extends Base {
  static readonly view: AnyView;
  static readonly props: Record<string, Default> = {};
  static readonly presents: boolean = false;

  static get observedAttributes(): Array<string> {
    return [
      ...Object.keys(this.props).map((name) => kebab(name)),
      "aria-label",
      "aria-labelledby",
      "class",
      "style",
    ];
  }

  readonly #values = new Map<string, Value>();
  readonly #dirty = new Set<string>();
  #mounted: MountedView<Spec> | null = null;
  #isSkeleton = false;
  #isDeferred = false;
  #isApplying = false;

  readonly #decide = (): (() => void) => {
    const isNative =
      this.isConnected &&
      this.#isNativeCapable &&
      getComputedStyle(this).appearance !== "base";
    return () => this.#render(isNative);
  };

  constructor() {
    super();
    install(this.#type);
    adopt(
      this.attachShadow({ mode: "open" }),
      ":host { display: inline-block; font-size: medium; }",
    );
  }

  get #type(): Constructor & { prototype: object } {
    const type: unknown = this.constructor;
    return type as Constructor & { prototype: object };
  }

  get #shape(): ViewShape | null {
    return viewShape(this.#type.view);
  }

  #isBindable(name: string): boolean {
    return (
      this.#shape?.props.some(
        (prop) => prop.name === name && prop.bindable != null,
      ) ?? false
    );
  }

  #label(): string {
    const label = this.getAttribute("aria-label");
    if (label != null && label.trim() !== "") return label.trim();
    const ids = this.getAttribute("aria-labelledby");
    if (ids != null) {
      const text = textOf(this.getRootNode(), ids);
      if (text !== "") return text;
    }
    const labels =
      (this as { labels?: NodeListOf<HTMLLabelElement> }).labels ?? [];
    const parts: Array<string> = Array.from(labels, (label) =>
      label.textContent.trim(),
    );
    return parts.join(" ");
  }

  #props(): ViewProps<Spec> {
    const props: Record<string, unknown> = {};
    for (const name of Object.keys(this.#type.props))
      props[name] = this.getProp(name);
    const events = this.#shape?.events ?? [];
    for (const event of events)
      props[`on${event.name.toLowerCase()}`] = (detail: unknown): unknown =>
        this.#fire(event.name, event.cancelable, detail);
    return { ...props, ...this.viewProps() } as ViewProps<Spec>;
  }

  #fire(name: string, isCancelable: boolean, detail: unknown): unknown {
    const props = this.#shape?.props ?? [];
    for (const prop of props) {
      if (
        detail == null ||
        typeof detail !== "object" ||
        prop.bindable !== name
      )
        continue;
      const value: unknown = Reflect.get(detail, prop.name);
      if (!(
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )) {
        continue;
      }

      this.#dirty.add(prop.name);
      this.#values.set(prop.name, value);
      this.updated(prop.name);
    }
    const event = new CustomEvent(name.toLowerCase(), {
      bubbles: true,
      cancelable: isCancelable,
      detail,
    });
    const isAllowed = this.dispatchEvent(event);
    return isCancelable ? isAllowed : undefined;
  }

  get #isNativeCapable(): boolean {
    return platform === "native" && this.#type.view.supported;
  }

  #schedule(): void {
    if (!this.#isNativeCapable) {
      this.#render(false);
      return;
    }
    this.#isDeferred = this.#mounted == null && !this.wantsView();
    if (this.#isDeferred) pending.delete(this.#decide);
    else pending.add(this.#decide);
  }

  #settle(): void {
    if (this.#isDeferred && this.wantsView()) {
      this.#isDeferred = false;
      pending.add(this.#decide);
    }
    if (pending.delete(this.#decide)) this.#decide()();
  }

  #render(isNative: boolean): void {
    const root = this.shadowRoot;
    if (root == null || !this.isConnected) return;
    if (isNative ? this.#mounted != null : this.#isSkeleton) return;
    const { presents } = this.#type;
    this.#mounted?.close();
    this.#mounted = null;
    this.#isSkeleton = false;
    if (!presents) root.replaceChildren();
    if (isNative) {
      const mount = this.#type.view.mount as (
        element: HTMLElement,
        props: ViewProps<Spec>,
      ) => MountedView<Spec> | null;
      this.#mounted = mount(this, this.#props());
    }
    if (this.#mounted == null) {
      this.#isSkeleton = true;
      if (!presents) this.skeleton(root);
    }
    this.updated(null);
  }

  #changed(name: string): void {
    this.refresh();
    this.updated(name);
  }

  #reference(id: string | null): Element | null {
    const root = this.getRootNode();
    if (id == null || !(root instanceof Document || root instanceof ShadowRoot))
      return null;
    return root.querySelector(`#${CSS.escape(id)}`);
  }

  protected get mounted(): MountedView<Spec> | null {
    this.#settle();
    return this.#mounted;
  }

  protected get methods(): ViewMethods<Spec> | null {
    return this.mounted?.methods ?? null;
  }

  protected get isNative(): boolean {
    return this.mounted != null;
  }

  protected getProp(name: string): Value {
    if (!Object.hasOwn(this.#type.props, name)) return "";
    const fallback = this.#type.props[name] ?? null;
    const value = this.#values.get(name);
    if (value != null) return value;
    if (name === LABEL && !this.hasAttribute(LABEL)) return this.#label();
    const attribute = this.getAttribute(kebab(name));
    if (fallback === null) return this.#reference(attribute);
    return convert(fallback, attribute);
  }

  protected setProp(name: string, value: Value): void {
    if (!Object.hasOwn(this.#type.props, name)) return;
    const fallback = this.#type.props[name] ?? null;
    if (fallback === null) {
      if (value instanceof Element) this.#values.set(name, value);
      else this.#values.delete(name);
      this.#changed(name);
      return;
    }
    const next =
      typeof fallback === "number"
        ? Number(value)
        : typeof fallback === "boolean"
          ? Boolean(value)
          : String(value);
    if (this.#isBindable(name)) {
      this.#dirty.add(name);
      this.#values.set(name, next);
    } else {
      this.#isApplying = true;
      if (typeof fallback === "boolean")
        this.toggleAttribute(kebab(name), next === true);
      else this.setAttribute(kebab(name), String(next));
      this.#isApplying = false;
    }
    this.#changed(name);
  }

  connectedCallback(): void {
    upgrade(this, Object.keys(this.#type.props));
    this.#schedule();
  }

  disconnectedCallback(): void {
    pending.delete(this.#decide);
    this.#isDeferred = false;
    this.#mounted?.close();
    this.#mounted = null;
  }

  attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    if (previous === next || this.#isApplying) return;
    if (name === "class" || name === "style") {
      this.#schedule();
      return;
    }
    const prop = Object.keys(this.#type.props).find(
      (each) => kebab(each) === name,
    );
    if (prop != null) {
      if (this.#dirty.has(prop)) return;
      this.#changed(prop);
    } else if (
      Object.hasOwn(this.#type.props, LABEL) &&
      !this.hasAttribute(LABEL)
    )
      this.#changed(LABEL);
  }

  protected emit(name: string, detail: unknown): boolean {
    const event = this.#shape?.events.find((each) => each.name === name);
    return this.#fire(name, event?.cancelable ?? false, detail) !== false;
  }

  protected refresh(): void {
    this.#mounted?.update(this.#props());
  }

  protected wantsView(): boolean {
    return true;
  }

  protected viewProps(): Partial<ViewProps<Spec>> {
    return {};
  }

  protected skeleton(_root: ShadowRoot): void {}

  protected updated(_name: string | null): void {}
}
