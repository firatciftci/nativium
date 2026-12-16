export default function setup(root: HTMLElement): void {
  root
    .querySelector('[data-id="canceled"]')
    ?.addEventListener("contextmenu", (event) => event.preventDefault());
}
