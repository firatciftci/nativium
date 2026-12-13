import { adopt, Base, BOX, define, forward, upgrade } from "./element.ts";

const STYLE = `
:host {
  display: contents !important;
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
}
`;

function optionValue(option: Element): string {
  return option.getAttribute("value") ?? option.textContent.trim();
}

function isEnabled(option: Element): boolean {
  return !option.hasAttribute("disabled");
}

export class NvCombobox extends Base {
  static readonly observedAttributes = ["open", "for", "value"];
  static readonly formAssociated = true;

  readonly #internals = this.attachInternals();
  readonly #surface: HTMLElement;
  #input: HTMLInputElement | null = null;
  #value: string | null = null;
  #active: HTMLElement | null = null;
  #listeners: Array<[string, (event: Event) => void]> = [];
  #observer: MutationObserver | null = null;
  #isReflecting = false;
  readonly #reposition = (): void => {
    this.#place();
  };

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    adopt(root, STYLE);
    this.#surface = document.createElement("div");
    this.#surface.part.add("listbox");
    this.#surface.setAttribute("role", "listbox");
    this.#surface.append(document.createElement("slot"));
    root.append(this.#surface);
    for (const type of ["beforetoggle", "toggle"])
      this.#surface.addEventListener(type, (event) => {
        if (!this.dispatchEvent(forward(event))) event.preventDefault();
      });
    for (const type of ["pointerdown", "mousedown"])
      this.addEventListener(type, (event) => {
        event.preventDefault();
      });
    this.addEventListener("click", (event) => {
      const option =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("option")
          : null;
      if (option?.closest("nv-combobox") === this) this.#choose(option);
    });
  }

  #options(): Array<HTMLElement> {
    return [...this.querySelectorAll<HTMLElement>("option")].filter((option) =>
      isEnabled(option),
    );
  }

  #decorate(): void {
    const value = this.value;
    for (const option of this.querySelectorAll("option")) {
      option.setAttribute("role", "option");
      option.ariaSelected = String(optionValue(option) === value);
      option.ariaDisabled = isEnabled(option) ? null : "true";
      option.toggleAttribute("data-active", option === this.#active);
    }
    if (this.#active != null && !this.#active.isConnected) this.#activate(null);
    this.#internals.setFormValue(value === "" ? null : value);
    this.#internals.setValidity(
      value === "" && this.hasAttribute("required")
        ? { valueMissing: true }
        : {},
    );
  }

  #activate(option: HTMLElement | null): void {
    this.#active?.removeAttribute("data-active");
    this.#active = option;
    option?.toggleAttribute("data-active", true);
    option?.scrollIntoView({ block: "nearest" });
    if (this.#input != null && "ariaActiveDescendantElement" in this.#input)
      Reflect.set(this.#input, "ariaActiveDescendantElement", option);
  }

  #move(step: number): void {
    const options = this.#options();
    if (options.length === 0) return;
    const current = this.#active == null ? -1 : options.indexOf(this.#active);
    const next =
      current === -1
        ? step > 0
          ? 0
          : options.length - 1
        : (current + step + options.length) % options.length;
    this.#activate(options[next] ?? null);
  }

  #choose(option: HTMLElement): void {
    if (!isEnabled(option)) return;
    this.#value = optionValue(option);
    if (this.#input != null)
      this.#input.value =
        option.getAttribute("label") ?? option.textContent.trim();
    this.#decorate();
    this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    this.open = false;
  }

  #key(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        this.open = true;
        this.#move(event.key === "ArrowDown" ? 1 : -1);
        break;
      }
      case "Enter": {
        if (!this.open || this.#active == null) return;
        this.#choose(this.#active);
        break;
      }
      case "Escape": {
        if (!this.open) return;
        this.open = false;
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
  }

  #bind(): void {
    for (const [type, listener] of this.#listeners)
      this.#input?.removeEventListener(type, listener);
    this.#listeners = [];
    const id = this.getAttribute("for");
    const root = this.getRootNode();
    const found =
      id == null || !(root instanceof Document || root instanceof ShadowRoot)
        ? null
        : root.querySelector(`#${CSS.escape(id)}`);
    this.#input = found instanceof HTMLInputElement ? found : null;
    const input = this.#input;
    if (input == null || !this.isConnected) return;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.ariaExpanded = String(this.open);
    const on = (type: string, listener: (event: Event) => void): void => {
      input.addEventListener(type, listener);
      this.#listeners.push([type, listener]);
    };
    on("input", () => {
      this.open = true;
      this.#activate(null);
    });
    on("keydown", (event) => {
      if (event instanceof KeyboardEvent) this.#key(event);
    });
    on("focusout", () => {
      this.open = false;
    });
  }

  #place(): void {
    const input = this.#input;
    if (input == null || !this.open) return;
    const rect = input.getBoundingClientRect();
    const top = visualViewport?.offsetTop ?? 0;
    const bottom =
      visualViewport == null ? innerHeight : top + visualViewport.height;
    const below = bottom - rect.bottom;
    const above = rect.top - top;
    const style = this.#surface.style;
    style.left = `${rect.left}px`;
    style.minWidth = `${rect.width}px`;
    style.maxHeight = "";
    const natural = this.#surface.getBoundingClientRect().height;
    const isBelow = below >= natural || below >= above;
    const room = Math.max(isBelow ? below : above, 0);
    if (natural > room) style.maxHeight = `${room}px`;
    style.top = `${isBelow ? rect.bottom : rect.top - Math.min(natural, room)}px`;
  }

  #track(isTracking: boolean): void {
    const method = isTracking ? "addEventListener" : "removeEventListener";
    window[method]("scroll", this.#reposition, true);
    window[method]("resize", this.#reposition);
    visualViewport?.[method]("resize", this.#reposition);
    visualViewport?.[method]("scroll", this.#reposition);
  }

  #sync(): void {
    if (!this.isConnected) return;
    const isShown = this.#surface.matches(":popover-open");
    if (!isShown && this.open) {
      this.#surface.showPopover(
        this.#input == null ? {} : { source: this.#input },
      );
      this.#track(true);
    } else if (isShown && !this.open) {
      this.#surface.hidePopover();
      this.#track(false);
    }
    this.#place();
    if (!this.open) this.#activate(null);
    if (this.#input != null) this.#input.ariaExpanded = String(this.open);
  }

  connectedCallback(): void {
    upgrade(this, ["open", "value"]);
    this.#surface.popover = "manual";
    this.#observer ??= new MutationObserver(() => {
      this.#decorate();
      this.#place();
    });
    this.#observer.observe(this, { childList: true, subtree: true });
    this.#bind();
    this.#decorate();
    this.#sync();
  }

  disconnectedCallback(): void {
    this.#track(false);
    this.#observer?.disconnect();
    for (const [type, listener] of this.#listeners)
      this.#input?.removeEventListener(type, listener);
    this.#listeners = [];
  }

  attributeChangedCallback(name: string): void {
    if (name === "for") this.#bind();
    else if (name === "value") this.#decorate();
    else if (!this.#isReflecting) this.#sync();
  }

  formResetCallback(): void {
    this.#value = null;
    this.#decorate();
  }

  get open(): boolean {
    return this.hasAttribute("open");
  }

  set open(isOpen: boolean) {
    this.toggleAttribute("open", isOpen);
  }

  get value(): string {
    return this.#value ?? this.getAttribute("value") ?? "";
  }

  set value(value: string) {
    this.#value = value;
    this.#decorate();
  }

  get name(): string {
    return this.getAttribute("name") ?? "";
  }

  get form(): HTMLFormElement | null {
    return this.#internals.form;
  }

  get validity(): ValidityState {
    return this.#internals.validity;
  }

  get willValidate(): boolean {
    return this.#internals.willValidate;
  }

  checkValidity(): boolean {
    return this.#internals.checkValidity();
  }
}

define("nv-combobox", NvCombobox);

declare global {
  interface HTMLElementTagNameMap {
    "nv-combobox": NvCombobox;
  }
}
