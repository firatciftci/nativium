import { one, stamp } from "./lib/dom.ts";
import { Notes } from "./lib/notes.ts";

export default function notes(root: HTMLElement): void {
  const input = one<HTMLInputElement>(root, ".note-input");
  const list = one(root, ".notes");
  const store = new Notes(() => {
    if (!list.isConnected) return;
    list.hidden = !store.isLoaded;
    const rows: Array<HTMLElement> = [];
    for (const note of store.items) {
      const row = stamp(root, ".note-template");
      one(row, ".note").textContent = note.text;
      const remove = one(row, "button");
      remove.ariaLabel = `Delete ${note.text}`;
      remove.addEventListener("click", () => void store.remove(note.id));
      rows.push(row);
    }
    list.replaceChildren(
      ...(rows.length > 0 ? rows : [stamp(root, ".notes-empty")]),
    );
  });
  one(root, ".notes-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void store.add(input.value);
    input.value = "";
  });
}
