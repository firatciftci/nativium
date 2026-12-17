import { define } from "./element.ts";
import { NvMenu } from "./menu.ts";

export class NvSelect extends NvMenu {
  static readonly formAssociated = true;

  static override get observedAttributes(): Array<string> {
    return [...super.observedAttributes, "value", "multiple"];
  }

  readonly #internals = this.attachInternals();
  #values: Array<string> | null = null;
  #observer: MutationObserver | null = null;

  #decorate(): void {
    const values = this.values;
    for (const option of this.options) {
      option.setAttribute("role", "option");
      option.tabIndex = -1;
      option.ariaSelected = String(values.includes(optionValue(option)));
      option.ariaDisabled = option.hasAttribute("disabled") ? "true" : null;
    }
    this.#internals.ariaMultiSelectable = String(this.multiple);
    if (this.multiple) {
      const data = new FormData();
      const name = this.getAttribute("name") ?? "";
      for (const value of values) data.append(name, value);
      this.#internals.setFormValue(data);
    } else this.#internals.setFormValue(values.at(0) ?? null);
    this.#internals.setValidity(
      this.hasAttribute("required") && values.length === 0
        ? { valueMissing: true }
        : {},
    );
  }

  protected override itemSelector(): string {
    return "option";
  }

  protected override popup(): "listbox" {
    return "listbox";
  }

  protected override mode(): "select" {
    return "select";
  }

  protected override initial(
    items: Array<HTMLElement>,
  ): HTMLElement | undefined {
    const values = this.values;
    return (
      items.find((item) => values.includes(optionValue(item))) ?? items.at(0)
    );
  }

  protected override perform(item: HTMLElement): boolean {
    const value = optionValue(item);
    const values = this.values;
    if (this.multiple)
      this.values = values.includes(value)
        ? values.filter((other) => other !== value)
        : [...values, value];
    else if (values[0] === value) return false;
    else this.values = [value];
    this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    return this.multiple;
  }

  protected override checked(item: HTMLElement): boolean {
    return this.values.includes(optionValue(item));
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#observer ??= new MutationObserver(() => {
      this.#decorate();
    });
    this.#observer.observe(this, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["value", "selected", "disabled"],
    });
    this.#decorate();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
  }

  override attributeChangedCallback(
    name: string,
    previous: string | null,
    next: string | null,
  ): void {
    if (name === "value" || name === "multiple") this.#decorate();
    else super.attributeChangedCallback(name, previous, next);
  }

  formResetCallback(): void {
    this.#values = null;
    this.#decorate();
  }

  get options(): Array<HTMLOptionElement> {
    return [...this.querySelectorAll("option")];
  }

  get selectedOptions(): Array<HTMLOptionElement> {
    const values = this.values;
    return this.options.filter((option) =>
      values.includes(optionValue(option)),
    );
  }

  get values(): Array<string> {
    if (this.#values != null) return this.#values;
    const value = this.getAttribute("value");
    if (value != null) return [value];
    return this.options
      .filter((option) => option.hasAttribute("selected"))
      .map((option) => optionValue(option));
  }

  set values(values: Array<string>) {
    this.#values = this.multiple ? [...values] : values.slice(0, 1);
    this.#decorate();
  }

  get value(): string {
    return this.values.at(0) ?? "";
  }

  set value(value: string) {
    this.values = value === "" ? [] : [value];
  }

  get multiple(): boolean {
    return this.hasAttribute("multiple");
  }

  set multiple(isMultiple: boolean) {
    this.toggleAttribute("multiple", isMultiple);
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

function optionValue(option: Element): string {
  return option.getAttribute("value") ?? option.textContent.trim();
}

define("nv-select", NvSelect);

declare global {
  interface HTMLElementTagNameMap {
    "nv-select": NvSelect;
  }
}
