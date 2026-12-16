import { mount, one, show } from "./mount.ts";

export default function Validation(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<form><input class="name" required minlength="3" maxlength="5"> <input class="email" type="email" required> <input class="count" type="number"> <button class="save">Save</button></form>',
      '<p class="log"></p>',
    ],
    "input:user-invalid { border-color: rgb(255, 0, 0); }",
  );
  const log: Array<string> = [];
  const push = (entry: string): void => {
    log.push(entry);
    show(one(body, ".log"), log.join(", "));
  };
  const name = one<HTMLInputElement>(body, ".name");
  name.addEventListener("invalid", () => push("invalid name"));
  one(body, ".email").addEventListener("invalid", () => push("invalid email"));
  one(body, "form").addEventListener("submit", (event) => {
    event.preventDefault();
    push(`submit ${name.value}`);
  });
  return cleanup;
}
