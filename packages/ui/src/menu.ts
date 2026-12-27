import type {
  Menu,
  MenuItem,
  MenuShowing,
  PresentedView,
} from "@nativium/core/internal/native";
import type { ViewProps } from "@nativium/core/native";
import { menuItems, MenuView, raiseView, trackView } from "#platform";
import { describe, describeAll } from "./describe.ts";
import {
  adopt,
  Base,
  BOX,
  define,
  forward,
  reflect,
  upgrade,
} from "./element.ts";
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
[popover][data-sub] {
  position-area: inline-end span-block-end;
}
`;

const ITEMS = "nv-menuitem, nv-menuitemcheckbox, nv-menuitemradio";
const LONG_PRESS = 500;
const OWNERS = "nv-menu, nv-select";
const RADIO_GROUP = "fieldset, nv-menu";
const picks = new WeakSet<Event>();

function isEnabled(item: HTMLElement): boolean {
  return !item.hasAttribute("disabled");
}

function checkedRadios(item: HTMLElement): Array<Element> {
  const group = item.closest(RADIO_GROUP);
  const radios = group?.querySelectorAll("nv-menuitemradio[checked]") ?? [];
  return [...radios].filter(
    (radio) => radio !== item && radio.closest(RADIO_GROUP) === group,
  );
}

function press(item: HTMLElement): (() => void) | null {
  const isRadio = item.localName === "nv-menuitemradio";
  if (!isRadio && item.localName !== "nv-menuitemcheckbox") return null;
  const wasChecked = item.hasAttribute("checked");
  const cleared = isRadio ? checkedRadios(item) : [];
  if (isRadio && wasChecked && cleared.length === 0) return null;
  item.toggleAttribute("checked", isRadio || !wasChecked);
  for (const radio of cleared) radio.removeAttribute("checked");
  return () => {
    item.toggleAttribute("checked", wasChecked);
    for (const radio of cleared) radio.setAttribute("checked", "");
  };
}

export class MenuBase extends NativeElement<Menu> {
  static override readonly view = MenuView;
  static override readonly presents = true;

  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "open", "for"];
  }

  readonly #surface: HTMLElement;
  #anchor: HTMLElement | null = null;
  #isShown = false;
  #showing = 0;
  #isMounted = false;
  #tracked: PresentedView | null = null;
  #untrack: (() => void) | null = null;
  #listeners: Array<[string, (event: Event) => void]> = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #isLongPressed = false;
  #isReflecting = false;
  #pressedOpen: boolean | null = null;
  #isSub = false;
  #toggledFrom: "closed" | "open" | null = null;
  #toggling: ReturnType<typeof setTimeout> | null = null;

  declare open: boolean;
  declare htmlFor: string;

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root == null) throw new Error("the element has no shadow root");
    adopt(root, STYLE);
    this.#surface = document.createElement("div");
    this.#surface.part.add(this.popup());
    this.#surface.setAttribute("role", this.popup());
    this.#surface.append(document.createElement("slot"));
    root.append(this.#surface);
    for (const type of ["beforetoggle", "toggle"])
      this.#surface.addEventListener(type, (event) => {
        this.#inner(event);
      });
    this.addEventListener(
      "click",
      (event) => {
        this.#activate(event);
      },
      { capture: true },
    );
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
      if (this.#anchor != null)
        describe(this.#anchor, { "aria-expanded": "false" });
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
    return this.#anchor != null && !this.#isSub && this.isNative;
  }

  #menu(): MenuShowing {
    return { showing: this.#showing, items: this.#items() };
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

  #announce(isOpening: boolean): boolean {
    const oldState = isOpening ? "closed" : "open";
    const newState = isOpening ? "open" : "closed";
    const before = new ToggleEvent("beforetoggle", {
      oldState,
      newState,
      cancelable: isOpening,
    });
    if (!this.dispatchEvent(before) || this.open !== isOpening) return false;
    this.#toggledFrom ??= oldState;
    if (this.#toggling != null) clearTimeout(this.#toggling);
    this.#toggling = setTimeout(() => {
      const from = this.#toggledFrom ?? oldState;
      this.#toggling = null;
      this.#toggledFrom = null;
      this.dispatchEvent(
        new ToggleEvent("toggle", { oldState: from, newState }),
      );
    }, 0);
    return true;
  }

  #opened(): boolean {
    if (!this.#announce(true)) {
      this.#reflect(false);
      return false;
    }
    this.#isShown = true;
    this.#showing += 1;
    this.#raise();
    return true;
  }

  #closed(): void {
    if (!this.#isShown) return;
    this.#isShown = false;
    this.#reflect(false);
    this.#announce(false);
  }

  #sync(): void {
    if (!this.isConnected) return;
    if (this.#isNativeMenu()) {
      if (this.open === this.#isShown) return;
      if (!this.open) {
        this.methods?.dismiss();
        this.#closed();
      } else if (this.#opened()) this.methods?.show(this.#menu());
      return;
    }
    const isShown = this.#surface.matches(":popover-open");
    if (this.open === isShown) return;
    if (!this.open) {
      this.#surface.hidePopover();
      return;
    }
    describeAll();
    this.#surface.showPopover(
      this.#anchor == null ? {} : { source: this.#anchor },
    );
    if (!this.#surface.matches(":popover-open")) {
      this.#reflect(false);
      return;
    }
    if (this.#anchor != null)
      describe(this.#anchor, { "aria-expanded": "true" });
    this.initial(this.items().filter((item) => isEnabled(item)))?.focus();
  }

  #choose(item: HTMLElement): boolean {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    picks.add(event);
    const undo = press(item);
    if (item.dispatchEvent(event)) return this.perform(item, undo != null);
    undo?.();
    return true;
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
    if (this.#isNativeMenu() || picks.has(event)) return;
    const undo = press(item);
    let isSettled = false;
    const settle = (current?: Event): void => {
      if (isSettled || (current != null && current !== event)) return;
      isSettled = true;
      removeEventListener("click", settle);
      if (event.defaultPrevented) undo?.();
      else if (!this.perform(item, undo != null)) this.#leave();
    };
    addEventListener("click", settle);
    setTimeout(settle, 0);
  }

  #leave(): void {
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
        if (!this.#isSub) return;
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
    this.#isSub = isSub;
    this.#surface.toggleAttribute("data-sub", isSub);
    const id = this.htmlFor;
    const root = this.getRootNode();
    this.#anchor = isSub
      ? parent.querySelector<HTMLElement>(":scope > nv-menuitem")
      : id === "" || !(root instanceof Document || root instanceof ShadowRoot)
        ? null
        : root.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    this.refresh();
    if (this.#isMounted) this.#track();
    const anchor = this.#anchor;
    if (anchor == null || !this.isConnected) return;
    if (isSub) {
      describe(anchor, { "aria-haspopup": "menu" });
      return;
    }
    const isContext = this.mode() === "context";
    if (!isContext) describe(anchor, { "aria-haspopup": this.popup() });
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
      if (!isContext && !this.matches(":disabled")) this.open = !wasOpen;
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
    return "dropdown";
  }

  protected checked(item: HTMLElement): boolean {
    return item.hasAttribute("checked");
  }

  protected initial(items: Array<HTMLElement>): HTMLElement | undefined {
    return items.at(0);
  }

  protected perform(item: HTMLElement, hasChanged: boolean): boolean {
    if (hasChanged) item.dispatchEvent(new Event("change", { bubbles: true }));
    return item.hasAttribute("keepopen");
  }

  protected override viewProps(): Partial<ViewProps<Menu>> {
    return {
      anchor: this.#isSub ? null : this.#anchor,
      mode: this.mode(),
      onrequest: () => {
        this.#reflect(true);
        if (this.#isShown || this.#opened()) return this.#menu();
        return { showing: this.#showing, items: [] };
      },
      onselect: ({ showing, id }) => {
        const isCurrent = showing === this.#showing;
        const element = find(this, id);
        const isKept = element != null && this.#choose(element) && isCurrent;
        if (isKept) return { keep: true, items: this.#items() };
        if (showing === this.#showing) this.#closed();
        else if (isCurrent) this.close();
        return { keep: false, items: [] };
      },
      ondismissed: ({ showing }) => {
        if (showing === this.#showing) this.#closed();
      },
    };
  }

  protected override wantsView(): boolean {
    return !this.#isSub && (this.open || this.mode() === "context");
  }

  protected override updated(name: string | null): void {
    if (name != null) return;
    this.#isMounted = this.isNative;
    this.#track();
    if (!this.#isNativeMenu()) this.#isShown = false;
  }

  override connectedCallback(): void {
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

export class NvMenu extends MenuBase {
  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "context"];
  }

  declare context: boolean;

  protected override mode(): "dropdown" | "context" {
    return this.context ? "context" : "dropdown";
  }
}

class NvMenuItem extends Base {
  static readonly observedAttributes = ["checked", "disabled"];
  protected readonly itemRole: string = "menuitem";

  declare disabled: boolean;
  declare keepOpen: boolean;
  declare label: string;
  declare destructive: boolean;

  connectedCallback(): void {
    upgrade(this);
    describe(this, {
      role: this.getAttribute("role") ?? this.itemRole,
      tabindex: this.getAttribute("tabindex") ?? "-1",
    });
    this.attributeChangedCallback();
  }

  attributeChangedCallback(): void {
    describe(this, {
      ...(this.itemRole !== "menuitem" && {
        "aria-checked": String(this.hasAttribute("checked")),
      }),
      "aria-disabled": this.disabled ? "true" : null,
    });
  }
}

class NvMenuItemCheckbox extends NvMenuItem {
  protected override readonly itemRole = "menuitemcheckbox";

  declare checked: boolean;
}

class NvMenuItemRadio extends NvMenuItem {
  protected override readonly itemRole = "menuitemradio";

  declare checked: boolean;
}

class NvSubmenu extends Base {}

reflect(MenuBase, { open: false, htmlFor: "" });
reflect(NvMenu, { context: false });
reflect(NvMenuItem, {
  disabled: false,
  keepOpen: false,
  label: "",
  destructive: false,
});
reflect(NvMenuItemCheckbox, { checked: false });
reflect(NvMenuItemRadio, { checked: false });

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
