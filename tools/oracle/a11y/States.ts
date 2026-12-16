export default function setup(root: HTMLElement): void {
  root.querySelector<HTMLElement>("[popover]")?.showPopover();
}
