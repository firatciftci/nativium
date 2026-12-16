export default function setup(root: HTMLElement): void {
  const [noFamily, noSize] = [
    ...root.querySelectorAll(":scope .fonts > p"),
  ].slice(8, 10);
  noFamily?.setAttribute("style", "font-size: 11px; font: 16px");
  noSize?.setAttribute("style", "font-size: 11px; font: bold Ahem");
}
