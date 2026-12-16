export default function setup(root: HTMLElement): void {
  for (const dialog of root.querySelectorAll("dialog")) dialog.showModal();
  root.querySelector<HTMLElement>("[popover]")?.showPopover();
}
