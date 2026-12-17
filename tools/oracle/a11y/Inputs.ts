export default function setup(root: HTMLElement): void {
  root.querySelector("input")?.setCustomValidity("Bad");
  const mixed = root.querySelectorAll<HTMLInputElement>(
    'input[type="checkbox"]',
  )[1];
  if (mixed != null) mixed.indeterminate = true;
}
