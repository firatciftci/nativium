export function mount(
  body: HTMLElement,
  markup: Array<string>,
  css = "",
): () => void {
  const style = document.createElement("style");
  style.textContent = css;
  if (css.length > 0) document.head.append(style);
  body.innerHTML = markup.join(" ");
  return () => {
    style.remove();
    body.replaceChildren();
  };
}

export function one<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
): T {
  const found = root.querySelector<T>(selector);
  if (found == null) throw new Error(`no ${selector}`);
  return found;
}

export function show(element: Element, value: unknown): void {
  const text = String(value);
  const { firstChild } = element;
  if (firstChild instanceof Text && firstChild === element.lastChild)
    firstChild.data = text;
  else element.textContent = text;
}
