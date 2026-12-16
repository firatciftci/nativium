export type Todo = { id: string; title: string; isDone: boolean };
export type Filter = "all" | "active" | "done";

const KEY = "todos";

function load(): Array<Todo> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (item): item is Todo =>
        typeof item === "object" &&
        item != null &&
        typeof (item as Todo).id === "string" &&
        typeof (item as Todo).title === "string" &&
        typeof (item as Todo).isDone === "boolean",
    );
  } catch {
    return [];
  }
}

export class Todos {
  items: Array<Todo> = load();
  filter: Filter = "all";

  get remaining(): number {
    return this.items.filter((todo) => !todo.isDone).length;
  }

  get visible(): Array<Todo> {
    return this.items.filter(
      (todo) =>
        this.filter === "all" || todo.isDone === (this.filter === "done"),
    );
  }

  add(title: string): void {
    const trimmed = title.trim();
    if (trimmed === "") return;
    this.items.push({ id: crypto.randomUUID(), title: trimmed, isDone: false });
    this.save();
  }

  toggle(id: string, isDone: boolean): void {
    for (const todo of this.items) if (todo.id === id) todo.isDone = isDone;
    this.save();
  }

  remove(id: string): void {
    this.items = this.items.filter((todo) => todo.id !== id);
    this.save();
  }

  clearDone(): void {
    this.items = this.items.filter((todo) => !todo.isDone);
    this.save();
  }

  save(): void {
    localStorage.setItem(KEY, JSON.stringify(this.items));
  }
}
