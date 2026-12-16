export default function setup(root: HTMLElement): void {
  const [a, b, c, d, wide] = root.querySelectorAll<HTMLElement>(
    ".box.local:not(.unscrolled)",
  );
  if (a != null) a.scrollTop = 30;
  if (b != null) b.scrollTop = 25;
  if (c != null) c.scrollTop = 20;
  if (d != null) d.scrollTop = 15;
  if (wide != null) wide.scrollLeft = 30;
}
