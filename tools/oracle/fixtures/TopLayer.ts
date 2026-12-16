export default function setup(root: HTMLElement): void {
  root.querySelector("dialog")?.showModal();
  root.querySelector<HTMLElement>("[popover]")?.showPopover();
}
