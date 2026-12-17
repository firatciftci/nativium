import type {
  Menu,
  MenuItem,
  PresentedView,
} from "@nativium/core/internal/native";
import type { ViewProps } from "@nativium/core/native";
import { menuItems, MenuView, raiseView, trackView } from "#platform";
import { adopt, Base, BOX, define, forward, upgrade } from "./element.ts";
import { entries, find } from "./menu-entries.ts";
import { NativeElement } from "./native-element.ts";

const STYLE = `
:host {
  display: contents !important;
  width: fit-content;
  overflow: auto;
}
[popover] {
  color: inherit;
  ${BOX.map((property) => `${property}: inherit;`).join("\n  ")}
  inset: auto;
  margin: 0;
  position-area: block-end span-inline-end;
  position-try-fallbacks: flip-block, flip-inline;
}
:host([data-sub]) [popover] {
  position-area: inline-end span-block-end;
}
`;

const ITEMS = "nv-menuitem, nv-menuitemcheckbox, nv-menuitemradio";
const LONG_PRESS = 500;

const OWNERS = "nv-menu, nv-select";

function isEnabled(item: HTMLElement): boolean {
  return !item.hasAttribute("disabled");
}

export class NvMenu extends NativeElement<Menu> {
  static override readonly view = MenuView;
  static override readonly presents = true;

  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "open", "for", "context"];
  }

  readonly #surface: HTMLElement;
  #anchor: HTMLElement | null = null;
  #isShown = false;
  #isMounted = false;
  #tracked: PresentedView | null = null;
  #untrack: (() => void) | null = null;
  #listeners: Array<[string, (event: Event) => void]> = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #isLongPressed = false;
  #isReflecting = false;
  #pressedOpen: boolean | null = null;

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root == null) throw new Error("the element has no shadow root");
    adopt(root, STYLE);
    this.#surface = document.createElement("div");
    this.#surface.part.add("menu");
    this.#surface.setAttribute("role", this.popup());
    this.#surface.append(document.createElement("slot"));
    root.append(this.#surface);
    for (const type of ["beforetoggle", "toggle"])
      this.#surface.addEventListener(type, (event) => {
        this.#inner(event);
      });
    this.addEventListener("click", (event) => {
      this.#activate(event);
    });
    this.addEventListener("keydown", (event) => {
      this.#key(event);
    });
    this.addEventListener("pointerover", (event) => {
      this.#hover(event);
    });
  }

  #inner(event: Event): void {
    if (!(event instanceof ToggleEvent)) return;
    const isClosing =
      event.type === "beforetoggle" && event.newState === "closed";
    if (isClosing) {
      this.#reflect(false);
      this.#anchor?.setAttribute("aria-expanded", "false");
    }
    if (!this.dispatchEvent(forward(event))) event.preventDefault();
  }

  #reflect(isOpen: boolean): void {
    if (this.open === isOpen) return;
    this.#isReflecting = true;
    this.toggleAttribute("open", isOpen);
    this.#isReflecting = false;
  }

  #isNativeMenu(): boolean {
    return (
      this.#anchor != null &&
      !Object.hasOwn(this.dataset, "sub") &&
      this.isNative
    );
  }

  #items(): Array<MenuItem> {
    return menuItems(entries(this, (item) => this.checked(item)));
  }

  #raise(): void {
    if (this.#tracked != null) raiseView(this.#tracked);
  }

  #track(): void {
    this.#untrack?.();
    this.#untrack = null;
    this.#tracked = null;
    const anchor = this.#anchor;
    if (anchor == null || !this.#isNativeMenu()) return;
    this.#tracked = {
      name: "menu",
      surface: null,
      anchor,
      mode: this.mode(),
      isOpen: () => this.#isShown,
      userDismiss: () => this.methods?.userDismiss() ?? false,
      userOpen: () => {
        this.methods?.userOpen();
      },
      userSelect: (id, title) => {
        this.methods?.userSelect(id, title);
      },
    };
    this.#untrack = trackView(this.#tracked);
  }

  #closed(): void {
    this.#isShown = false;
    this.#reflect(false);
  }

  #sync(): void {
    if (!this.isConnected) return;
    if (this.#isNativeMenu()) {
      if (this.open === this.#isShown) return;
      this.#isShown = this.open;
      if (this.open) {
        this.#raise();
        this.methods?.show(this.#items());
      } else this.methods?.dismiss();
      return;
    }
    const isShown = this.#surface.matches(":popover-open");
    if (this.open === isShown) return;
    if (!this.open) {
      this.#surface.hidePopover();
      return;
    }
    this.#surface.showPopover(
      this.#anchor == null ? {} : { source: this.#anchor },
    );
    if (!this.#surface.matches(":popover-open")) {
      this.#reflect(false);
      return;
    }
    this.#anchor?.setAttribute("aria-expanded", "true");
    this.initial(this.items().filter((item) => isEnabled(item)))?.focus();
  }

  #choose(item: HTMLElement): boolean {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    if (!item.dispatchEvent(event)) return item.hasAttribute("keepopen");
    return this.#select(item);
  }

  #select(item: HTMLElement): boolean {
    const event = new Event("select", { bubbles: true, cancelable: true });
    if (!item.dispatchEvent(event)) return true;
    return this.perform(item);
  }

  #activate(event: MouseEvent): void {
    const item =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(this.itemSelector())
        : null;
    if (item?.closest(OWNERS) !== this) return;
    if (!isEnabled(item)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (item.parentElement?.localName === "nv-submenu") {
      item.parentElement
        .querySelector<HTMLElementTagNameMap["nv-menu"]>(":scope > nv-menu")
        ?.show();
      return;
    }
    if (event.defaultPrevented || this.#isNativeMenu() || this.#select(item))
      return;
    this.close();
    for (
      let menu = this.parentElement?.closest("nv-menu") ?? null;
      menu != null;
      menu = menu.parentElement?.closest("nv-menu") ?? null
    )
      menu.close();
    this.#anchor?.focus();
  }

  #key(event: KeyboardEvent): void {
    const items = this.items().filter((item) => isEnabled(item));
    const active = document.activeElement;
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
    let target: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown": {
        target = items[(current + 1) % items.length];
        break;
      }
      case "ArrowUp": {
        target = items.at(current <= 0 ? -1 : current - 1);
        break;
      }
      case "Home": {
        target = items.at(0);
        break;
      }
      case "End": {
        target = items.at(-1);
        break;
      }
      case "Enter":
      case " ": {
        items[current]?.click();
        break;
      }
      case "ArrowRight": {
        items[current]?.parentElement
          ?.querySelector<HTMLElementTagNameMap["nv-menu"]>(":scope > nv-menu")
          ?.show();
        break;
      }
      case "ArrowLeft": {
        if (!Object.hasOwn(this.dataset, "sub")) return;
        this.close();
        this.#anchor?.focus();
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
    event.stopPropagation();
    target?.focus();
  }

  #hover(event: PointerEvent): void {
    if (event.pointerType !== "mouse" || !(event.target instanceof Element))
      return;
    const item = event.target.closest<HTMLElement>(this.itemSelector());
    if (item?.closest(OWNERS) !== this) return;
    item.focus();
    for (const submenu of this.querySelectorAll<
      HTMLElementTagNameMap["nv-menu"]
    >(":scope > nv-submenu > nv-menu"))
      submenu.toggle(submenu.parentElement === item.parentElement);
  }

  #bind(): void {
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
    const parent = this.parentElement;
    const isSub = parent?.localName === "nv-submenu";
    this.toggleAttribute("data-sub", isSub);
    const id = this.getAttribute("for");
    const root = this.getRootNode();
    this.#anchor = isSub
      ? parent.querySelector<HTMLElement>(":scope > nv-menuitem")
      : id == null || !(root instanceof Document || root instanceof ShadowRoot)
        ? null
        : root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    this.refresh();
    if (this.#isMounted) this.#track();
    const anchor = this.#anchor;
    if (anchor == null || !this.isConnected) return;
    if (isSub) {
      anchor.setAttribute("aria-haspopup", "menu");
      return;
    }
    const isContext = this.mode() === "context";
    if (!isContext) anchor.setAttribute("aria-haspopup", this.popup());
    const on = (type: string, listener: (event: Event) => void): void => {
      anchor.addEventListener(type, listener, { capture: true });
      this.#listeners.push([type, listener]);
    };
    on("pointerdown", (event) => {
      this.#pressedOpen = this.open;
      if (
        !isContext ||
        this.#isNativeMenu() ||
        !(event instanceof PointerEvent) ||
        event.pointerType === "mouse"
      )
        return;
      this.#cancel();
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#isLongPressed = true;
        this.open = true;
      }, LONG_PRESS);
    });
    for (const type of ["pointerup", "pointercancel"])
      on(type, () => {
        this.#cancel();
      });
    on("click", (event) => {
      const wasOpen = this.#pressedOpen ?? this.open;
      this.#pressedOpen = null;
      if (this.#isLongPressed) {
        this.#isLongPressed = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!isContext) this.open = !wasOpen;
    });
    on("contextmenu", (event) => {
      if (!isContext) return;
      event.preventDefault();
      this.open = true;
    });
  }

  #cancel(): void {
    if (this.#timer != null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  protected items(): Array<HTMLElement> {
    return [...this.querySelectorAll<HTMLElement>(this.itemSelector())].filter(
      (item) => item.closest(OWNERS) === this,
    );
  }

  protected itemSelector(): string {
    return ITEMS;
  }

  protected popup(): "menu" | "listbox" {
    return "menu";
  }

  protected mode(): "dropdown" | "context" | "select" {
    return this.hasAttribute("context") ? "context" : "dropdown";
  }

  protected checked(item: HTMLElement): boolean {
    return item.hasAttribute("checked");
  }

  protected initial(items: Array<HTMLElement>): HTMLElement | undefined {
    return items.at(0);
  }

  protected perform(item: HTMLElement): boolean {
    if (item.localName === "nv-menuitemcheckbox") {
      item.toggleAttribute("checked");
      item.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (item.localName === "nv-menuitemradio") {
      const scope = item.closest("fieldset, nv-menu");
      const radios = scope?.querySelectorAll("nv-menuitemradio") ?? [];
      for (const other of radios)
        if (other !== item) other.removeAttribute("checked");
      if (!item.hasAttribute("checked")) {
        item.setAttribute("checked", "");
        item.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    return item.hasAttribute("keepopen");
  }

  protected override viewProps(): Partial<ViewProps<Menu>> {
    return {
      anchor: Object.hasOwn(this.dataset, "sub") ? null : this.#anchor,
      mode: this.mode(),
      onrequest: () => {
        this.#isShown = true;
        this.#raise();
        this.#reflect(true);
        return this.#items();
      },
      onselect: ({ id }) => {
        const element = find(this, id);
        if (element != null && this.#choose(element))
          return { keep: true, items: this.#items() };
        this.#closed();
        return { keep: false, items: [] };
      },
      ondismissed: () => {
        this.#closed();
      },
    };
  }

  protected override wantsView(): boolean {
    return (
      !Object.hasOwn(this.dataset, "sub") &&
      (this.open || this.mode() === "context")
    );
  }

  protected override updated(name: string | null): void {
    if (name != null) return;
    this.#isMounted = this.isNative;
    this.#track();
    if (!this.#isNativeMenu()) this.#isShown = false;
  }

  override connectedCallback(): void {
    upgrade(this, ["open"]);
    super.connectedCallback();
    this.#surface.popover = "auto";
    this.#bind();
    this.#sync();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#isMounted = false;
    this.#untrack?.();
    this.#untrack = null;
    this.#tracked = null;
    this.#isShown = false;
    this.#cancel();
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
  }

  override attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    switch (name) {
      case "open": {
        if (!this.#isReflecting) this.#sync();
        break;
      }
      case "for":
      case "context": {
        this.#bind();
        if (!this.#isMounted && this.wantsView()) this.#track();
        break;
      }
      default: {
        super.attributeChangedCallback(name, previous, next);
      }
    }
  }

  get open(): boolean {
    return this.hasAttribute("open");
  }

  set open(isOpen: boolean) {
    this.toggleAttribute("open", isOpen);
  }

  show(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  toggle(isOpen?: boolean): boolean {
    this.open = isOpen ?? !this.open;
    return this.open;
  }
}

class NvMenuItem extends Base {
  static readonly observedAttributes = ["checked", "disabled"];
  protected readonly itemRole: string = "menuitem";

  connectedCallback(): void {
    if (!this.hasAttribute("role")) this.setAttribute("role", this.itemRole);
    if (!this.hasAttribute("tabindex")) this.tabIndex = -1;
    if (this.itemRole !== "menuitem" && this.hasAttribute("defaultchecked"))
      this.toggleAttribute("checked", true);
    this.attributeChangedCallback();
  }

  attributeChangedCallback(): void {
    if (this.itemRole !== "menuitem")
      this.setAttribute("aria-checked", String(this.hasAttribute("checked")));
    this.ariaDisabled = this.hasAttribute("disabled") ? "true" : null;
  }

  get checked(): boolean {
    return this.hasAttribute("checked");
  }

  set checked(isChecked: boolean) {
    this.toggleAttribute("checked", isChecked);
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(isDisabled: boolean) {
    this.toggleAttribute("disabled", isDisabled);
  }
}

class NvMenuItemCheckbox extends NvMenuItem {
  protected override readonly itemRole = "menuitemcheckbox";
}

class NvMenuItemRadio extends NvMenuItem {
  protected override readonly itemRole = "menuitemradio";
}

class NvSubmenu extends Base {}

define("nv-menu", NvMenu);
define("nv-menuitem", NvMenuItem);
define("nv-menuitemcheckbox", NvMenuItemCheckbox);
define("nv-menuitemradio", NvMenuItemRadio);
define("nv-submenu", NvSubmenu);

declare global {
  interface HTMLElementTagNameMap {
    "nv-menu": NvMenu;
    "nv-menuitem": NvMenuItem;
    "nv-menuitemcheckbox": NvMenuItemCheckbox;
    "nv-menuitemradio": NvMenuItemRadio;
    "nv-submenu": NvSubmenu;
  }
}

export type { NvMenuItem, NvMenuItemCheckbox, NvMenuItemRadio, NvSubmenu };
