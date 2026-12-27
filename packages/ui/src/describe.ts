import { platform } from "#platform";
import { writeAttribute } from "./element.ts";

type Attributes = Record<string, string | null>;

const waiting = new Map<Element, Attributes>();
const page = { isHydrated: platform === "native", isWatched: false };

function write(element: Element, attributes: Attributes): void {
  for (const [name, value] of Object.entries(attributes))
    writeAttribute(element, name, value);
}

function touched(event: Event): void {
  if (event.composedPath().some((each) => waiting.has(each as Element)))
    describeAll();
}

function whenIdle(): void {
  if (typeof requestIdleCallback === "function")
    requestIdleCallback(describeAll);
  else setTimeout(describeAll, 200);
}

function watch(): void {
  if (page.isWatched) return;
  page.isWatched = true;
  for (const type of ["focusin", "pointerdown"])
    document.addEventListener(type, touched, { capture: true });
  if (document.readyState === "complete") whenIdle();
  else addEventListener("load", whenIdle, { once: true });
}

export function describeAll(): void {
  if (page.isHydrated) return;
  page.isHydrated = true;
  for (const type of ["focusin", "pointerdown"])
    document.removeEventListener(type, touched, { capture: true });
  for (const [element, attributes] of waiting) write(element, attributes);
  waiting.clear();
}

export function describe(element: Element, attributes: Attributes): void {
  if (element.matches(":focus")) describeAll();
  if (page.isHydrated) {
    write(element, attributes);
    return;
  }
  waiting.set(element, { ...waiting.get(element), ...attributes });
  watch();
}
