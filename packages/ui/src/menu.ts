import { attachMenu } from "#present";
import type { MenuView } from "./present/overlay.ts";
import { adopt, Base, BOX, define, forward, upgrade } from "./element.ts";

const STYLE = `
:host {
  display: contents !important;
  width: fit-content;
  min-width: 8rem;
  padding: 0.25em;
  border: solid;
  background-color: Canvas;
  color: CanvasText;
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

export class NvMenu extends Base {
  static readonly observedAttributes: Array<string> = [
    "open",
    "for",
    "context",
  ];

  readonly #surface: HTMLElement;
  #anchor: HTMLElement | null = null;
  #native: MenuView | null = null;
  #listeners: Array<[string, (event: Event) => void]> = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #isLongPressed = false;
  #isReflecting = false;
  #pressedOpen: boolean | null = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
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

  #sync(): void {
    if (!this.isConnected) return;
    if (this.#native != null) {
      if (this.open) this.#native.show();
      else this.#native.hide();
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
    if (item == null || item.closest(OWNERS) !== this) return;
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
    if (event.defaultPrevented || this.#native != null || this.#select(item))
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
    if (item == null || item.closest(OWNERS) !== this) return;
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
    this.#native?.destroy();
    this.#native = null;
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
    const anchor = this.#anchor;
    if (anchor == null || !this.isConnected) return;
    if (isSub) {
      anchor.setAttribute("aria-haspopup", "menu");
      return;
    }
    const mode = this.mode();
    const isContext = mode === "context";
    if (!isContext) anchor.setAttribute("aria-haspopup", this.popup());
    this.#native = attachMenu({
      anchor,
      mode,
      root: this,
      isChecked: (item) => this.checked(item),
      select: (item) => this.#choose(item),
      opened: () => {
        this.#reflect(true);
      },
      closed: () => {
        this.#reflect(false);
      },
    });
    const on = (type: string, listener: (event: Event) => void): void => {
      anchor.addEventListener(type, listener, { capture: true });
      this.#listeners.push([type, listener]);
    };
    on("pointerdown", (event) => {
      this.#pressedOpen = this.open;
      if (
        !isContext ||
        this.#native != null ||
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

  connectedCallback(): void {
    upgrade(this, ["open"]);
    this.#surface.popover = "auto";
    this.#bind();
    this.#sync();
  }

  disconnectedCallback(): void {
    this.#cancel();
    for (const [type, listener] of this.#listeners)
      this.#anchor?.removeEventListener(type, listener, true);
    this.#listeners = [];
    this.#native?.destroy();
    this.#native = null;
  }

  attributeChangedCallback(name: string): void {
    if (name !== "open") this.#bind();
    else if (!this.#isReflecting) this.#sync();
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
