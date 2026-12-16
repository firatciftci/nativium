import type { Filter, Todo } from "./todos.ts";
import "./app.css";
import { Todos } from "./todos.ts";

const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["active", "Active"],
  ["done", "Done"],
];

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const created = Object.assign(document.createElement(tag), properties);
  created.append(...children);
  return created;
}

export default function app(body: HTMLElement): () => void {
  const todos = new Todos();
  const input = element("input", {
    className: "new",
    placeholder: "What needs doing?",
    enterKeyHint: "done",
    autocomplete: "off",
  });
  input.setAttribute("aria-label", "New todo");
  const add = element("button", { className: "add", disabled: true }, "Add");
  const form = element("form", {}, input, " ", add);
  const nav = element("nav");
  const list = element("ul");
  const remaining = element("p", { className: "remaining" });
  const clear = element("button", { className: "clear" }, "Clear done");
  const footer = element("footer", {}, remaining, " ", clear);
  const main = element(
    "main",
    {},
    element("h1", {}, "Todos"),
    " ",
    form,
    " ",
    list,
  );
  body.replaceChildren(main);

  function item(todo: Todo): HTMLLIElement {
    const box = element("input", { type: "checkbox", checked: todo.isDone });
    box.addEventListener("change", () => {
      todos.toggle(todo.id, box.checked);
      update();
    });
    const remove = element("button", { className: "delete" }, "×");
    remove.setAttribute("aria-label", `Delete ${todo.title}`);
    remove.addEventListener("click", () => {
      todos.remove(todo.id);
      update();
    });
    const label = element(
      "label",
      {},
      box,
      " ",
      element("span", {}, todo.title),
    );
    return element(
      "li",
      { className: todo.isDone ? "done" : "" },
      label,
      " ",
      remove,
    );
  }

  function update(): void {
    const hasItems = todos.items.length > 0;
    nav.replaceChildren(
      ...FILTERS.map(([value, label]) => {
        const button = element("button", { className: "filter" }, label);
        button.setAttribute("aria-pressed", String(todos.filter === value));
        button.addEventListener("click", () => {
          todos.filter = value;
          update();
        });
        return button;
      }),
    );
    const { visible } = todos;
    list.replaceChildren(
      ...(visible.length > 0
        ? visible.map((todo) => item(todo))
        : [
            element(
              "li",
              { className: "empty" },
              hasItems ? "Nothing here." : "Nothing to do yet.",
            ),
          ]),
    );
    const left = todos.remaining;
    remaining.textContent = `${left} ${left === 1 ? "item" : "items"} left`;
    clear.disabled = left === todos.items.length;
    if (hasItems && !nav.isConnected) {
      form.after(" ", nav);
      list.after(" ", footer);
    }
    if (!hasItems && nav.isConnected)
      for (const shown of [nav, footer]) {
        shown.previousSibling?.remove();
        shown.remove();
      }
  }

  input.addEventListener("input", () => {
    add.disabled = input.value.trim() === "";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    todos.add(input.value);
    input.value = "";
    add.disabled = true;
    update();
  });
  clear.addEventListener("click", () => {
    todos.clearDone();
    update();
  });
  update();
  return () => body.replaceChildren();
}
