import { mount } from "./mount.ts";

export default function Suggestions(body: HTMLElement): () => void {
  return mount(body, [
    '<input id="fruit" list="fruits">',
    '<input id="plain">',
    '<datalist id="fruits"><option value="Apple"></option> <option value="Banana">Yellow</option> <option value="Cherry" disabled></option> <option value=""></option></datalist>',
  ]);
}
