export default function setup(root: HTMLElement): void {
  const offsets = [30, 20, 10];
  for (const [index, element] of [
    ...root.querySelectorAll<HTMLElement>(".scroll"),
  ].entries())
    element.scrollTop = offsets[index] ?? 0;
}
