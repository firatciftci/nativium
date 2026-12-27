import type { HeadlessFrame } from "./headless-frames.ts";
import type { HeadlessStub } from "./headless-web-natives.ts";
import type { MenuEntry } from "./native-types.ts";
import type {
  Descriptor,
  HeadlessNatives as SpecNatives,
} from "./native/types.ts";
import type { MenuItem, MenuReply, MenuShowing } from "./web/menu.native.ts";
import { FrameStub } from "./headless-frames.ts";
import { HeadlessMedia } from "./headless-media.ts";
import { webStub } from "./headless-web-natives.ts";
import {
  emitToObject,
  isObjectObserved,
  nativeObjectOf,
} from "./native/objects.ts";

type Props = Record<string, unknown>;

export type HeadlessSurface = {
  readonly name: string;
  readonly props: Record<string, unknown>;
  readonly phase: "idle" | "presenting" | "presented" | "dismissing";
  readonly items: Array<MenuEntry> | null;
};

type Emit = (type: string, detail: unknown) => unknown;

type Surface = {
  -readonly [Key in keyof HeadlessSurface]: HeadlessSurface[Key];
} & { readonly handle: number; readonly emit: Emit; showing: number };

const PRESENTERS = new Set([
  "@nativium/ui/NvDialog",
  "@nativium/ui/NvPopover",
  "sn.menu",
]);

function container(item: MenuItem, children: Array<MenuEntry>): MenuEntry {
  return item.kind === "section"
    ? {
        kind: "section",
        ...(item.title !== "" && { title: item.title }),
        children,
      }
    : {
        kind: "submenu",
        id: item.id,
        title: item.title,
        ...(item.disabled && { disabled: true }),
        ...(item.icon != null && { icon: item.icon }),
        children,
      };
}

function leaf(item: MenuItem): MenuEntry {
  return {
    kind:
      item.kind === "checkbox" || item.kind === "radio" ? item.kind : "item",
    id: item.id,
    title: item.title,
    ...(item.disabled && { disabled: true }),
    ...(item.destructive && { destructive: true }),
    ...(item.kind !== "item" && { checked: item.checked }),
    ...(item.shortcut !== "" && { shortcut: item.shortcut }),
    ...(item.icon != null && { icon: item.icon }),
  };
}

function nest(items: Array<MenuItem>): Array<MenuEntry> {
  const lists = new Map<number, Array<MenuEntry>>([[-1, []]]);
  for (const [index, item] of items.entries()) {
    const list = lists.get(item.parent) ?? [];
    if (item.kind !== "section" && item.kind !== "submenu") {
      list.push(leaf(item));
      continue;
    }
    const children: Array<MenuEntry> = [];
    lists.set(index, children);
    list.push(container(item, children));
  }
  return lists.get(-1) ?? [];
}

export type HeadlessView = {
  readonly name: string;
  readonly element: HTMLElement;
  readonly props: Record<string, unknown>;
};

export type HeadlessViewContext = {
  readonly props: Record<string, unknown>;
  emit: (type: string, detail?: unknown) => unknown;
};

type SpecView = HeadlessView & { props: Record<string, unknown> };

export type HeadlessCall = {
  name: string;
  method: string;
  args: Array<unknown>;
};

export type { HeadlessStub } from "./headless-web-natives.ts";

export type HeadlessNativeTools = {
  readonly log: Array<HeadlessCall>;
  view: (name: string) => HeadlessView;
  emit: (
    target: string | HeadlessView | object,
    type: string,
    detail?: unknown,
  ) => unknown;
  isObserved: (target: string | object, event: string) => boolean;
  resize: (view: HeadlessView, width: number, height: number) => void;
  frame: (target: Element) => HeadlessFrame;
};

type WebObserve = (
  type: string,
  emit: (detail: unknown) => unknown,
) => () => void;

function hasWebView(web: unknown): boolean {
  return (
    typeof web === "object" &&
    web != null &&
    typeof Reflect.get(web, "default") === "function"
  );
}

type SurfaceCore = {
  setSurface: (
    id: number,
    width?: number | null,
    insets?: Array<number> | null,
  ) => void;
  setViewMeasure: (
    measure:
      | ((
          node: number,
          knownWidth: number,
          knownHeight: number,
          availableWidth: number,
          availableHeight: number,
          fontSize: number,
        ) => Array<number> | null)
      | null,
  ) => void;
};

type Screen = { width: number; height: number; safeArea?: Array<number> };

const MARGIN = 16;

function idOf(
  items: Array<MenuEntry> | null | undefined,
  title: string,
): string | null {
  const entries = items ?? [];
  for (const item of entries) {
    if (item.kind !== "section" && item.title === title) return item.id;
    const nested = "children" in item ? idOf(item.children, title) : null;
    if (nested != null) return nested;
  }
  return null;
}

type HeadlessElements = {
  byId: (node: number) => HTMLElement | null;
  idOf: (element: Element) => number;
};

export class HeadlessNatives implements HeadlessNativeTools {
  private readonly core: SurfaceCore;
  private readonly screen: () => Screen;
  private handles = 0;
  private readonly elements: HeadlessElements | undefined;
  private readonly stubs = new Map<string, HeadlessStub>();
  private readonly viewStubs = new Map<string, HeadlessStub>();
  private readonly webModules = new Set<string>();
  private readonly webObservers = new Map<string, () => void>();
  private readonly observed = new Map<string, Set<string>>();
  private readonly descriptors = new Map<string, Descriptor>();
  private readonly specViews = new Set<SpecView>();
  private readonly frames = new Set<FrameStub>();
  private readonly emitters = new Map<
    string,
    (event: string, detail: unknown) => unknown
  >();
  readonly views = new Map<number, Surface>();
  readonly log: Array<HeadlessCall> = [];
  readonly specs: SpecNatives = {
    bind: (name, descriptor, emit, web) => {
      this.emitters.set(name, emit);
      this.descriptors.set(name, descriptor);
      if (descriptor.view != null)
        return !this.viewStubs.has(name) && hasWebView(web);
      if (this.stubs.has(name)) return this.webModules.has(name);
      const stub = webStub(web);
      if (stub == null) return false;
      this.stubs.set(name, stub);
      this.webModules.add(name);
      return true;
    },
    call: (name, member, args) => {
      if (!name.startsWith("sn."))
        this.log.push({ name, method: member, args });
      const stub = this.stubs.get(name);
      const body: unknown =
        stub == null ? undefined : Reflect.get(stub, member);
      if (typeof body === "function")
        return Reflect.apply(body, stub, args) as unknown;
      if (this.webModules.has(name))
        throw new DOMException(
          `${name}.${member} isn't available on the web; its spec names no web implementation`,
          "NotSupportedError",
        );
    },
    get: (name, member) => {
      const stub = this.stubs.get(name);
      const value: unknown =
        stub == null ? undefined : Reflect.get(stub, member);
      return typeof value === "function" ? (value as () => unknown)() : value;
    },
    set: (name, member, value) => {
      this.log.push({ name, method: member, args: [value] });
      const stub = this.stubs.get(name);
      if (stub != null) Reflect.set(stub, member, value);
    },
    construct: (name, owner, args, emit) => {
      const view = this.descriptors.get(name)?.view;
      if (view?.instance === owner) return this.builtIn(name, args, emit);
      this.log.push({ name, method: `new ${owner}`, args });
      const Stub: unknown = this.stubs.get(name)?.[owner];
      if (typeof Stub !== "function")
        throw new DOMException(
          `the headless stub for ${name} has no ${owner} class`,
          "NotSupportedError",
        );
      return Reflect.construct(Stub, args) as object;
    },
    observe: (name, member, isActive) => {
      if (!name.startsWith("sn."))
        this.log.push({
          name,
          method: isActive ? "observe" : "unobserve",
          args: [member],
        });
      const set = this.observed.get(name) ?? new Set<string>();
      if (isActive) set.add(member);
      else set.delete(member);
      this.observed.set(name, set);
      if (this.webModules.has(name)) this.observeWeb(name, member, isActive);
    },
  };

  constructor(
    core: SurfaceCore,
    screen: () => Screen,
    {
      modules = {},
      views = {},
      elements,
    }: {
      modules?: Record<string, HeadlessStub> | undefined;
      views?: Record<string, HeadlessStub> | undefined;
      elements?: HeadlessElements;
    } = {},
  ) {
    this.core = core;
    this.screen = screen;
    this.elements = elements;
    for (const [name, stub] of Object.entries(modules)) this.module(name, stub);
    for (const [name, stub] of Object.entries(views))
      this.viewStubs.set(name, stub);
    core.setViewMeasure((node, knownWidth, knownHeight, width, height, size) =>
      this.measure(
        node,
        knownWidth < 0 ? width : knownWidth,
        knownHeight < 0 ? height : knownHeight,
        size,
      ),
    );
  }

  private measure(
    node: number,
    width: number,
    height: number,
    fontSize: number,
  ): Array<number> | null {
    for (const view of this.specViews) {
      if (this.elements?.idOf(view.element) !== node) continue;
      const measure = this.viewStubs.get(view.name)?.measure as
        | ((
            this: HeadlessViewContext,
            width: number,
            height: number,
            fontSize: number,
          ) => { width: number; height: number })
        | undefined;
      if (measure == null) return null;
      const size = measure.call(
        { props: view.props, emit: () => {} },
        width,
        height,
        fontSize,
      );
      return [size.width, size.height];
    }
    return null;
  }

  private observeWeb(name: string, member: string, isActive: boolean): void {
    const key = `${name}.${member}`;
    this.webObservers.get(key)?.();
    this.webObservers.delete(key);
    const observe: unknown = this.stubs.get(name)?.observe;
    if (!isActive || typeof observe !== "function") return;
    this.webObservers.set(
      key,
      (observe as WebObserve).call(this.stubs.get(name), member, (detail) =>
        this.emitters.get(name)?.(member, detail),
      ),
    );
  }

  private builtIn(
    name: string,
    args: Array<unknown>,
    emit: (type: string, detail: unknown) => unknown,
  ): object {
    const [node, props] = args as [number, Props];
    if (name === "sn.frame") {
      const frame = new FrameStub(node, props as { page: Array<string> }, emit);
      this.frames.add(frame);
      return frame;
    }
    if (name === "sn.media") return new HeadlessMedia(node, props, emit);
    if (PRESENTERS.has(name)) return this.presenter(name, props, emit);
    const view = this.descriptors.get(name)?.view;
    return this.specView(name, view?.methods ?? [], args);
  }

  private specView(
    name: string,
    methods: Array<string>,
    [node, props]: Array<unknown>,
  ): SpecView {
    const { elements, log, specViews } = this;
    const stub = this.viewStubs.get(name);
    const created: SpecView = {
      name,
      get element() {
        const element = elements?.byId(Number(node));
        if (element == null)
          throw new Error(`the ${name} view's element is gone`);
        return element;
      },
      props: { ...(props as Props) },
    };
    const members: Record<string, (...args: Array<unknown>) => unknown> = {
      update: (changed, next) => {
        log.push({ name, method: "update", args: [changed, next] });
        created.props = { ...(next as Props) };
      },
      close: () => {
        log.push({ name, method: "close", args: [] });
        specViews.delete(created);
      },
    };
    const context: HeadlessViewContext = {
      get props() {
        return created.props;
      },
      emit: (type, detail = {}) => this.emit(created, type, detail),
    };
    for (const method of methods)
      members[method] = (...args) => {
        this.log.push({ name, method, args });
        const body = stub?.[method] as
          | ((this: HeadlessViewContext, ...each: Array<unknown>) => unknown)
          | undefined;
        return body?.apply(context, args);
      };
    Object.assign(created, members);
    specViews.add(created);
    return created;
  }

  private nodeOf(value: unknown): number | null {
    if (!(value instanceof Object)) return null;
    return this.elements?.idOf(value as Element) ?? null;
  }

  private shown(name: string, props: Props): { name: string; props: Props } {
    return {
      name:
        name === "sn.menu"
          ? "menu"
          : name === "@nativium/ui/NvPopover"
            ? "popover"
            : String(props.kind),
      props: {
        ...props,
        surface: this.nodeOf(props.content),
        anchor: this.nodeOf(props.anchor),
      },
    };
  }

  private presenter(name: string, props: Props, emit: Emit): object {
    this.handles += 1;
    const view: Surface = {
      handle: this.handles,
      ...this.shown(name, props),
      phase: "idle",
      items: null,
      showing: 0,
      emit,
    };
    this.views.set(view.handle, view);
    return {
      update: (_: number, next: Props) => {
        const before = this.surfaceOf(view);
        Object.assign(view, this.shown(name, next));
        const after = this.surfaceOf(view);
        if (before != null && before !== after)
          this.core.setSurface(before, null, null);
        if (name !== "sn.menu") this.follow(view, next.presented === true);
        this.place(view);
      },
      close: () => {
        this.close(view);
      },
      dismiss: () => {
        if (view.phase !== "idle") view.phase = "dismissing";
      },
      userDismiss: (reason: string) => this.dismiss(view.handle, reason),
      show: ({ showing, items }: MenuShowing) => {
        view.items = nest(items);
        view.showing = showing;
        if (view.phase === "presented") return;
        view.phase = "presented";
        this.raise(view);
      },
      userOpen: () => {
        this.open(view.handle);
      },
      userSelect: (id: string, title: string) => {
        if (id === "") this.selectTitle(view.handle, title);
        else this.select(view.handle, id);
      },
    };
  }

  private follow(view: Surface, isOpen: boolean): void {
    const isShown = isOpen && this.surfaceOf(view) != null;
    if (isShown && view.phase === "idle") view.phase = "presenting";
    else if (
      !isShown &&
      (view.phase === "presenting" || view.phase === "presented")
    )
      view.phase = "dismissing";
  }

  private close(view: Surface): void {
    this.views.delete(view.handle);
    const surface = this.surfaceOf(view);
    if (surface != null) this.core.setSurface(surface, null, null);
  }

  private raise(view: Surface): void {
    this.views.delete(view.handle);
    this.views.set(view.handle, view);
  }

  private surfaceOf(view: Surface): number | null {
    return typeof view.props.surface === "number" ? view.props.surface : null;
  }

  private place(view: Surface): void {
    const surface = this.surfaceOf(view);
    if (surface == null) return;
    const { width, safeArea = [0, 0, 0, 0] } = this.screen();
    const bottom = safeArea[2] ?? 0;
    switch (view.name) {
      case "sheet":
      case "dialog": {
        this.core.setSurface(surface, width, [0, 0, bottom, 0]);
        break;
      }
      case "alert": {
        this.core.setSurface(surface, Math.min(width - 3 * MARGIN, 400), null);
        break;
      }
      default: {
        this.core.setSurface(surface, width - 2 * MARGIN, null);
      }
    }
  }

  closeAll(): void {
    for (const view of this.views.values()) this.close(view);
  }

  isBound(name: string): boolean {
    return this.emitters.has(name);
  }

  module(name: string, stub: HeadlessStub): void {
    this.stubs.set(name, stub);
  }

  view(name: string): HeadlessView {
    for (const view of this.specViews) if (view.name === name) return view;
    throw new Error(`no native view named ${name} is mounted`);
  }

  resize(view: HeadlessView, width: number, height: number): void {
    const object = nativeObjectOf(view);
    if (object == null) throw new TypeError("expected a native view");
    emitToObject(object, "resize", { width, height });
  }

  isObserved(target: string | object, event: string): boolean {
    if (typeof target === "string")
      return this.observed.get(target)?.has(event) === true;
    const object = nativeObjectOf(target);
    if (object == null) throw new TypeError("expected a native object");
    return isObjectObserved(object, event);
  }

  emit(
    target: string | HeadlessView | object,
    type: string,
    detail: unknown = {},
  ): unknown {
    const object = nativeObjectOf(target);
    if (object != null) return emitToObject(object, type, detail) ?? null;
    if (typeof target === "string") {
      const emit = this.emitters.get(target);
      if (emit == null)
        throw new Error(`nothing uses the native module ${target}`);
      return emit(type, detail) ?? null;
    }
    throw new TypeError("expected a native view or module");
  }

  frame(target: Element): HeadlessFrame {
    if (this.elements == null) throw new Error("this host has no elements");
    const id = this.elements.idOf(target);
    for (const frame of this.frames)
      if (!frame.isOpen) this.frames.delete(frame);
      else if (frame.node === id) return frame;
    throw new Error("the element has no loaded frame");
  }

  step(): boolean {
    let isChanged = false;
    for (const view of this.views.values()) {
      if (view.phase === "presenting") {
        view.phase = "presented";
        isChanged = true;
      } else if (view.phase === "dismissing") {
        view.phase = "idle";
        isChanged = true;
        view.emit("dismissed", { showing: view.showing });
      }
    }
    return isChanged;
  }

  presented(): Array<Surface> {
    return [...this.views.values()].filter(
      (view) => view.phase === "presented" || view.phase === "presenting",
    );
  }

  top(): Surface | null {
    return this.presented().at(-1) ?? null;
  }

  dismiss(handle: number, reason: string): boolean {
    const view = this.views.get(handle);
    if (view == null || view.phase === "idle") return false;
    const isAllowed =
      view.name === "menu" || view.emit("dismissRequest", { reason }) !== false;
    if (isAllowed) view.phase = "dismissing";
    return isAllowed;
  }

  selectTitle(handle: number, title: string): void {
    const id = idOf(this.views.get(handle)?.items, title);
    if (id == null) throw new Error(`no menu item is titled ${title}`);
    this.select(handle, id);
  }

  select(handle: number, id: string): void {
    const view = this.views.get(handle);
    if (view == null) return;
    const { showing } = view;
    const reply = view.emit("select", { showing, id }) as MenuReply | undefined;
    if (view.showing !== showing) return;
    if (reply?.keep === true) view.items = nest(reply.items);
    else view.phase = "dismissing";
  }

  open(handle: number): void {
    const view = this.views.get(handle);
    if (view == null) return;
    const menu = view.emit("request", undefined) as MenuShowing | undefined;
    if (menu?.items.length === 0) return;
    view.items = menu == null ? null : nest(menu.items);
    view.showing = menu?.showing ?? 0;
    view.phase = "presented";
    this.raise(view);
  }
}
