const globals: {
  HTMLElement?: typeof HTMLElement;
  customElements?: CustomElementRegistry;
} = globalThis;

export const Base = globals.HTMLElement ?? (class {} as typeof HTMLElement);

export const BOX = [
  "background",
  "border",
  "border-radius",
  "box-shadow",
  "box-sizing",
  "padding",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "overflow",
  "opacity",
];

export function forward(event: Event): Event {
  if (event instanceof ToggleEvent)
    return new ToggleEvent(event.type, {
      oldState: event.oldState,
      newState: event.newState,
      cancelable: event.cancelable,
    });
  return new Event(event.type, { cancelable: event.cancelable });
}

const sheets = new Map<string, CSSStyleSheet>();

export function adopt(root: ShadowRoot, css: string): void {
  let sheet = sheets.get(css);
  if (sheet == null) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    sheets.set(css, sheet);
  }
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

export function define(name: string, element: CustomElementConstructor): void {
  if (globals.customElements?.get(name) == null)
    globals.customElements?.define(name, element);
}

type Reflected = string | number | boolean;

const reflected = new Set<string>();

export function attributeOf(name: string): string {
  return name === "htmlFor" ? "for" : name.toLowerCase();
}

export function fromAttribute(
  fallback: Reflected,
  attribute: string | null,
): Reflected {
  if (typeof fallback === "boolean") return attribute != null;
  if (attribute == null) return fallback;
  if (typeof fallback === "string") return attribute;
  const number = Number(attribute);
  return attribute.trim() === "" || !Number.isFinite(number)
    ? fallback
    : number;
}

export function toAttribute(
  fallback: Reflected,
  value: unknown,
): string | null {
  const isTruthy = Boolean(value);
  if (value == null) return null;
  if (typeof fallback === "boolean") return isTruthy ? "" : null;
  if (typeof fallback === "string") return String(value);
  return value === "" ? null : String(Number(value));
}

export function writeAttribute(
  element: HTMLElement,
  name: string,
  value: string | null,
): void {
  if (element.getAttribute(name) === value) return;
  if (value == null) {
    element.removeAttribute(name);
    return;
  }
  element.setAttribute(name, value);
}

export function accessor(
  target: { readonly prototype: object },
  name: string,
  fallback: Pick<PropertyDescriptor, "get" | "set">,
): void {
  const { prototype } = target;
  const descriptor =
    Object.getOwnPropertyDescriptor(prototype, name) ?? fallback;
  const attribute = attributeOf(name);
  const spellings = attribute === "for" ? [name] : new Set([name, attribute]);
  for (const each of spellings)
    Object.defineProperty(prototype, each, {
      ...descriptor,
      configurable: true,
      enumerable: each === name,
    });
}

export function reflect(
  target: { readonly prototype: object },
  fallbacks: Record<string, Reflected>,
): void {
  for (const [name, fallback] of Object.entries(fallbacks)) {
    const attribute = attributeOf(name);
    reflected.add(name);
    accessor(target, name, {
      get(this: HTMLElement): Reflected {
        return fromAttribute(fallback, this.getAttribute(attribute));
      },
      set(this: HTMLElement, value: unknown) {
        writeAttribute(this, attribute, toAttribute(fallback, value));
      },
    });
  }
}

export function missing(
  control: "input" | "select",
): [ValidityStateFlags, string] {
  const required = document.createElement(control);
  required.required = true;
  return [{ valueMissing: true }, required.validationMessage];
}

export function upgrade(
  element: HTMLElement,
  names: ReadonlyArray<string> = [],
): void {
  const spellings = new Set(
    [...reflected, ...names].flatMap((name) => [name, attributeOf(name)]),
  );
  for (const name of spellings) {
    if (!Object.hasOwn(element, name)) continue;
    const value: unknown = Reflect.get(element, name);
    Reflect.deleteProperty(element, name);
    Reflect.set(element, name, value);
  }
}
