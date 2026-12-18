import type { ViewProps } from "@nativium/core/native";
import type {
  BarItem,
  NvNavigationBar as NavigationBarSpec,
} from "./navigation-bar.native.ts";
import { adopt, Base, define } from "./element.ts";
import { NativeElement } from "./native-element.ts";
import NavigationBarView from "./navigation-bar.native.ts";

const HOST = ":host { display: contents !important; }";
const SKELETON = `:host { display: block !important; }
[part="bar"] { display: flex; align-items: center; }
[part="title"] { flex: 1; min-width: 0; }
[part="back"][hidden], [part="subheading"]:empty { display: none; }`;
const PRIORITIES = new Set(["high", "low"]);

type History = { canGoBack?: boolean };

function canGoBack(): boolean {
  const navigation: unknown = Reflect.get(globalThis, "navigation");
  if (navigation instanceof EventTarget)
    return (navigation as History).canGoBack === true;
  return history.length > 1;
}

export class NvBarItem extends Base {
  static get observedAttributes(): Array<string> {
    return ["slot", "symbol", "priority", "disabled"];
  }

  constructor() {
    super();
    this.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.click();
    });
    this.addEventListener("click", (event) => {
      if (this.disabled) event.stopImmediatePropagation();
    });
  }

  #syncDisabled(): void {
    this.setAttribute("aria-disabled", String(this.disabled));
    this.tabIndex = this.disabled ? -1 : 0;
  }

  get symbol(): string {
    return this.getAttribute("symbol") ?? "";
  }

  set symbol(value: string) {
    this.setAttribute("symbol", value);
  }

  get priority(): string {
    const value = this.getAttribute("priority") ?? "";
    return PRIORITIES.has(value) ? value : "standard";
  }

  set priority(value: string) {
    this.setAttribute("priority", value);
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(value: boolean) {
    this.toggleAttribute("disabled", value);
  }

  get placement(): "leading" | "trailing" {
    return this.slot === "leading" ? "leading" : "trailing";
  }

  connectedCallback(): void {
    if (!this.hasAttribute("role")) this.setAttribute("role", "button");
    this.#syncDisabled();
  }

  attributeChangedCallback(name: string): void {
    if (name === "disabled") this.#syncDisabled();
  }
}

export class NvNavigationBar extends NativeElement<NavigationBarSpec> {
  static override readonly view = NavigationBarView;
  static override readonly props = { heading: "", subheading: "" };

  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "back-hidden"];
  }

  readonly #observer: MutationObserver | null =
    typeof MutationObserver === "function"
      ? new MutationObserver(() => {
          this.#changed();
        })
      : null;

  readonly #onNavigate = (): void => {
    this.#changed();
  };

  #back: HTMLButtonElement | null = null;
  #heading: HTMLElement | null = null;
  #subheading: HTMLElement | null = null;

  declare heading: string;
  declare subheading: string;

  constructor() {
    super();
    const root = this.shadowRoot;
    if (root != null) adopt(root, HOST);
  }

  #changed(): void {
    this.refresh();
    this.updated(null);
  }

  #isBackShown(): boolean {
    return !this.backHidden && canGoBack();
  }

  get backHidden(): boolean {
    return this.hasAttribute("back-hidden");
  }

  set backHidden(value: boolean) {
    this.toggleAttribute("back-hidden", value);
  }

  get barItems(): Array<NvBarItem> {
    return [...this.children].filter(
      (child): child is NvBarItem => child instanceof NvBarItem,
    );
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#observer?.observe(this, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["slot", "symbol", "priority", "disabled"],
    });
    const navigation: unknown = Reflect.get(globalThis, "navigation");
    if (navigation instanceof EventTarget)
      navigation.addEventListener("currententrychange", this.#onNavigate);
    else addEventListener("popstate", this.#onNavigate);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
    const navigation: unknown = Reflect.get(globalThis, "navigation");
    if (navigation instanceof EventTarget)
      navigation.removeEventListener("currententrychange", this.#onNavigate);
    else removeEventListener("popstate", this.#onNavigate);
  }

  override attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    super.attributeChangedCallback(name, previous, next);
    if (name === "back-hidden" && previous !== next) this.#changed();
  }

  goBack(): void {
    const event = new Event("back", { cancelable: true });
    if (this.dispatchEvent(event)) history.back();
  }

  protected override viewProps(): Partial<ViewProps<NavigationBarSpec>> {
    const items: Array<BarItem> = Array.from(this.barItems, (item, id) => ({
      id,
      title: item.textContent.trim(),
      symbol: item.symbol,
      placement: item.placement,
      priority: item.priority,
      disabled: item.disabled,
    }));
    return {
      back: this.#isBackShown(),
      items,
      onitem: ({ id }) => {
        const item = this.barItems[id];
        if (item != null && !item.disabled) item.click();
      },
      onback: () => {
        this.goBack();
      },
    };
  }

  protected override skeleton(root: ShadowRoot): void {
    adopt(root, SKELETON);
    const bar = document.createElement("header");
    bar.part.add("bar");
    const back = document.createElement("button");
    back.type = "button";
    back.part.add("back");
    back.textContent = "Back";
    back.addEventListener("click", () => {
      this.goBack();
    });
    const leading = document.createElement("div");
    leading.part.add("leading");
    const leadingSlot = document.createElement("slot");
    leadingSlot.name = "leading";
    leading.append(leadingSlot);
    const title = document.createElement("div");
    title.part.add("title");
    const heading = document.createElement("div");
    heading.part.add("heading");
    heading.setAttribute("role", "heading");
    heading.setAttribute("aria-level", "1");
    const subheading = document.createElement("div");
    subheading.part.add("subheading");
    title.append(heading, subheading);
    const trailing = document.createElement("div");
    trailing.part.add("trailing");
    const trailingSlot = document.createElement("slot");
    trailingSlot.name = "trailing";
    trailing.append(document.createElement("slot"), trailingSlot);
    bar.append(back, leading, title, trailing);
    root.append(bar);
    this.#back = back;
    this.#heading = heading;
    this.#subheading = subheading;
  }

  protected override updated(_name: string | null): void {
    const root = this.shadowRoot;
    if (root == null || this.#back == null) return;
    if (this.#back.getRootNode() !== root) {
      this.#back = null;
      root.adoptedStyleSheets = root.adoptedStyleSheets.slice(0, -1);
      return;
    }
    this.#back.hidden = !this.#isBackShown();
    if (this.#heading != null) this.#heading.textContent = this.heading;
    if (this.#subheading != null)
      this.#subheading.textContent = this.subheading;
  }
}

define("nv-bar-item", NvBarItem);
define("nv-navigation-bar", NvNavigationBar);

declare global {
  interface HTMLElementTagNameMap {
    "nv-bar-item": NvBarItem;
    "nv-navigation-bar": NvNavigationBar;
  }
}
