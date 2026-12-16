export default function setup(root: HTMLElement): void {
  const [flex, grid] = root.querySelectorAll<HTMLElement>(".parent");
  const changes: Array<[HTMLElement | null | undefined, string, string]> = [
    [flex, "display", "flex"],
    [grid, "display", "grid"],
    [root.querySelector<HTMLElement>(".sized"), "height", "auto"],
    [root.querySelector<HTMLElement>(".row"), "width", "150px"],
  ];
  for (const [element, property, value] of changes) {
    if (element == null) continue;
    void element.offsetHeight;
    element.style.setProperty(property, value);
  }
}
