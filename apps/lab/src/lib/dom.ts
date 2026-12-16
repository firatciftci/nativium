export function one<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
): T {
  const found = root.querySelector<T>(selector);
  if (found == null) throw new Error(`nothing matches ${selector}`);
  return found;
}

export function stamp(root: ParentNode, selector: string): HTMLElement {
  const copy = one<HTMLTemplateElement>(
    root,
    selector,
  ).content.firstElementChild?.cloneNode(true);
  if (!(copy instanceof HTMLElement))
    throw new TypeError(`${selector} holds no element`);
  return copy;
}

export function press(button: HTMLElement, isPressed: boolean): void {
  button.ariaPressed = String(isPressed);
}
