import { mount, one, show } from "./mount.ts";

export default function Toggles(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<input class="mixed" type="checkbox">',
    '<details class="details"><summary class="summary">More</summary>Body</details>',
    '<button class="reset">Mix</button>',
    '<p class="state">true|false</p>',
  ]);
  const mixed = one<HTMLInputElement>(body, ".mixed");
  const details = one<HTMLDetailsElement>(body, ".details");
  const state = one(body, ".state");
  const update = (): void =>
    show(state, `${mixed.indeterminate}|${details.open}`);
  mixed.indeterminate = true;
  mixed.addEventListener("change", update);
  details.addEventListener("toggle", update);
  one(body, ".reset").addEventListener("click", () => {
    mixed.indeterminate = true;
    update();
  });
  return cleanup;
}
