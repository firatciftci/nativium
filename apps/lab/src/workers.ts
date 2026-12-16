import type { Item, Order, Result } from "./lib/items.ts";
import { one, press, stamp } from "./lib/dom.ts";
import ItemsWorker from "./lib/items-worker.ts?worker";
import { COUNT, generate, search } from "./lib/items.ts";

export default function workers(root: HTMLElement): () => void {
  const input = one<HTMLInputElement>(root, ".worker-search");
  const main = one<HTMLInputElement>(root, ".worker-main");
  const status = one(root, ".worker-status");
  const list = one(root, ".worker-items");
  const byScore = one(root, ".sort-score");
  const byName = one(root, ".sort-name");
  const worker = new ItemsWorker({ name: "items" });
  let order: Order = "score";
  let pending = 0;
  let local: Array<Item> | null = null;

  const show = (result: Result): void => {
    status.textContent = `${result.count.toLocaleString("en-US")} matches in ${result.elapsed} ms`;
    const rows: Array<HTMLElement> = [];
    for (const item of result.items) {
      const row = stamp(root, ".worker-item-template");
      const [name, score] = row.children;
      if (name != null) name.textContent = item.name;
      if (score != null) score.textContent = String(item.score);
      rows.push(row);
    }
    list.replaceChildren(
      ...(rows.length > 0 ? rows : [stamp(root, ".worker-empty")]),
    );
  };

  const run = (): void => {
    pending += 1;
    status.textContent = "Searching…";
    const query = { id: pending, text: input.value, order };
    if (!main.checked) {
      worker.postMessage(query);
      return;
    }
    local ??= generate(COUNT);
    show(search(local, query));
  };

  const sort = (next: Order): void => {
    order = next;
    press(byScore, next === "score");
    press(byName, next === "name");
    run();
  };

  worker.addEventListener("message", (event: MessageEvent<Result>) => {
    if (event.data.id === pending) show(event.data);
  });
  input.addEventListener("input", run);
  main.addEventListener("change", run);
  byScore.addEventListener("click", () => sort("score"));
  byName.addEventListener("click", () => sort("name"));
  list.replaceChildren(stamp(root, ".worker-empty"));
  run();
  return () => worker.terminate();
}
