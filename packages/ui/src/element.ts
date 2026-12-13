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

export function upgrade(element: HTMLElement, names: Array<string>): void {
  for (const name of names) {
    if (!Object.hasOwn(element, name)) continue;
    const value: unknown = Reflect.get(element, name);
    Reflect.deleteProperty(element, name);
    Reflect.set(element, name, value);
  }
}
