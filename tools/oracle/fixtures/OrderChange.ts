export default function setup(root: HTMLElement): void {
  const [first, flex, last] =
    root.querySelectorAll<HTMLElement>(".grid, .flex");
  if (first != null) {
    void first.offsetHeight;
    for (const [index, child] of [...first.children].entries())
      if (child instanceof HTMLElement) child.style.order = String(3 - index);
  }
  if (flex?.firstElementChild instanceof HTMLElement) {
    void flex.offsetHeight;
    flex.firstElementChild.style.order = "1";
  }
  if (!(
    last?.firstElementChild instanceof HTMLElement &&
    last.lastElementChild instanceof HTMLElement
  )) {
    return;
  }

  void last.offsetHeight;
  last.lastElementChild.style.order = "-1";
  void last.offsetHeight;
  last.lastElementChild.style.order = "";
  last.firstElementChild.style.order = "5";
}
