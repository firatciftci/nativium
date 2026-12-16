export default function setup(root: HTMLElement): void {
  const checked = root.querySelectorAll<HTMLInputElement>(
    ":scope .checks input",
  )[1];
  if (checked != null) checked.checked = true;
  const changed = root.querySelector<HTMLElement>(":scope .changed");
  if (changed == null) return;
  void changed.offsetHeight;
  changed.querySelector(":scope > :nth-child(2)")?.classList.add("on");
  changed.querySelector(":scope > :nth-child(3)")?.setAttribute("data-on", "");
}
