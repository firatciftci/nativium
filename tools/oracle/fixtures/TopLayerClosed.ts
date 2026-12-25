export default function setup(root: HTMLElement): void {
  const dialog = root.querySelector("dialog");
  dialog?.showModal();
  dialog?.getBoundingClientRect();
  dialog?.removeAttribute("open");
}
