import { mount, one, show } from "./mount.ts";

export default function Form(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<form><input class="title"> <input class="amount" type="number"> <label class="done"><input type="checkbox"> Done</label> <label><input class="s" type="radio" name="size" value="s"> S</label> <label><input class="m" type="radio" name="size" value="m"> M</label> <input class="tag-a" type="checkbox" value="a"> <input class="tag-b" type="checkbox" value="b"> <input class="guarded" type="checkbox"> <label for="notes">Notes</label> <textarea id="notes"></textarea> <button class="add">Add</button></form>',
    '<p class="state"></p>',
    '<p class="submitted"></p>',
    '<p class="events"></p>',
    `<p class="saved"></p>`,
    '<div class="scroller" style="overflow: auto; height: 100px"><div style="height: 400px">tall</div></div>',
    '<div class="scheme" style="color-scheme: light dark; background-color: field; color: canvastext"><span class="only-light" style="color-scheme: light; color: canvastext">light</span></div>',
    '<div class="safe" style="padding-top: env(safe-area-inset-top, 7px)">safe</div>',
  ]);
  const title = one<HTMLInputElement>(body, ".title");
  const amount = one<HTMLInputElement>(body, ".amount");
  const done = one<HTMLInputElement>(body, ".done input");
  const guarded = one<HTMLInputElement>(body, ".guarded");
  const notes = one<HTMLTextAreaElement>(body, "#notes");
  const radios = [...body.querySelectorAll<HTMLInputElement>('[name="size"]')];
  const tags = [...body.querySelectorAll<HTMLInputElement>(".tag-a, .tag-b")];
  const submitted: Array<string> = [];
  const events: Array<string> = [];
  amount.value = "1";
  one<HTMLInputElement>(body, ".m").checked = true;
  show(one(body, ".saved"), localStorage.getItem("saved") ?? "");
  const update = (): void => {
    const size = radios.find((radio) => radio.checked)?.value ?? "";
    const picked = tags.filter((tag) => tag.checked).map((tag) => tag.value);
    const number = amount.value === "" ? null : Number(amount.value);
    show(
      one(body, ".state"),
      `${title.value}|${number}|${done.checked}|${size}|${picked.join(",")}|${guarded.checked}|${notes.value}`,
    );
    show(one(body, ".submitted"), submitted.join(","));
    show(one(body, ".events"), events.join(","));
  };
  for (const type of ["input", "change", "focus", "blur"])
    title.addEventListener(type, () => {
      events.push(type);
      update();
    });
  for (const input of [amount, notes]) input.addEventListener("input", update);
  for (const input of [done, guarded, ...radios, ...tags])
    input.addEventListener("change", update);
  guarded.addEventListener("click", (event) => event.preventDefault());
  one(body, "form").addEventListener("submit", (event) => {
    event.preventDefault();
    submitted.push(title.value);
    localStorage.setItem("saved", title.value);
    title.value = "";
    update();
  });
  update();
  return cleanup;
}
