import { mount, one, show } from "./mount.ts";

export default function Select(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<select class="one"><option value="apple">Apple</option> <option value="pear">Pear</option> <option value="fig" disabled>Fig</option> <optgroup label="Citrus"><option value="lime">Lime</option></optgroup> <optgroup label="Off" disabled><option value="kiwi">Kiwi</option></optgroup></select>',
    '<select class="many" multiple><option value="a">A</option> <option value="b">B</option></select>',
    '<select class="off" disabled><option>Off</option></select>',
    '<p class="state"></p>',
  ]);
  const single = one<HTMLSelectElement>(body, ".one");
  const many = one<HTMLSelectElement>(body, ".many");
  const events: Array<string> = [];
  single.value = "pear";
  for (const option of many.options) option.selected = option.value === "b";
  const update = (): void => {
    const tags = [...many.selectedOptions].map((option) => option.value);
    show(
      one(body, ".state"),
      `${single.value}|${tags.join(",")}|${events.join(" ")}`,
    );
  };
  const log = (event: Event): void => {
    const target = event.target as HTMLSelectElement;
    events.push(`${event.type}:${target.className}:${target.value}`);
    update();
  };
  for (const select of [single, many])
    for (const type of ["input", "change"]) select.addEventListener(type, log);
  update();
  return cleanup;
}
