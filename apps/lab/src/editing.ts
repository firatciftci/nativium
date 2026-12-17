import { one } from "./lib/dom.ts";

export default function editing(root: HTMLElement): void {
  const type = one(root, ".input-type");
  one(root, ".rich-note").addEventListener("beforeinput", (event) => {
    type.textContent = `Last input: ${event.inputType}`;
  });
}
