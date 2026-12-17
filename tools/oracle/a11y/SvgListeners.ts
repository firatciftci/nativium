export default function setup(root: HTMLElement): void {
  const listen = (selector: string, type: string): void => {
    root.querySelector(selector)?.addEventListener(type, () => {});
  };
  listen(".click", "click");
  listen(".pointer", "pointerdown");
  listen(".mouse", "mouseover");
  listen(".key", "keydown");
}
