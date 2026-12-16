import { mount, one, show } from "./mount.ts";

export default function A11y(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<input class="field" aria-label="Field">',
    '<button class="save">Save 0</button>',
    '<input class="volume" type="range" min="0" max="10" aria-label="Volume">',
    '<button class="menu" aria-expanded="false">Menu</button>',
    '<details class="more"><summary>More</summary>Hidden body</details>',
    '<p class="log"></p>',
    '<p class="note"></p>',
    '<p class="volume-value">4</p>',
  ]);
  const log: Array<string> = [];
  let count = 0;
  let isExpanded = false;
  const record = (event: Event): void => {
    log.push(event.type);
    show(one(body, ".log"), log.join(" "));
  };
  const field = one<HTMLInputElement>(body, ".field");
  field.addEventListener("input", () => show(one(body, ".note"), field.value));
  const save = one(body, ".save");
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"])
    save.addEventListener(type, record);
  save.addEventListener("click", (event) => {
    record(event);
    count++;
    show(save, `Save ${count}`);
  });
  const volume = one<HTMLInputElement>(body, ".volume");
  volume.value = "4";
  volume.addEventListener("input", (event) => {
    show(one(body, ".volume-value"), volume.value);
    record(event);
  });
  volume.addEventListener("change", (event) => {
    show(one(body, ".volume-value"), volume.value);
    record(event);
  });
  const menu = one(body, ".menu");
  menu.addEventListener("click", () => {
    isExpanded = !isExpanded;
    menu.setAttribute("aria-expanded", String(isExpanded));
  });
  return cleanup;
}
