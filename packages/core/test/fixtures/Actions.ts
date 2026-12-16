import { mount, one, show } from "./mount.ts";

export default function Actions(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<div class="card">Card</div>',
    '<button class="toggle">Toggle</button>',
    '<div class="message" aria-actions="reply archive delete">Message</div>',
    '<button id="reply">Reply</button>',
    '<button id="archive">Archive</button>',
    '<button id="delete" disabled>Delete</button>',
    '<svg class="chart" width="100" height="50"><rect x="10" y="10" width="20" height="30"><title>Bar</title></rect><g transform="translate(50 5)"><circle cx="10" cy="10" r="10" role="button" aria-label="Point"></circle></g></svg>',
    '<p class="log"></p>',
  ]);
  const log: Array<string> = [];
  const push = (entry: string): void => {
    log.push(entry);
    show(one(body, ".log"), log.join(" "));
  };
  const open = (event: MouseEvent): void => {
    event.preventDefault();
    push(`menu ${event.button}`);
  };
  let card = one(body, ".card");
  card.addEventListener("contextmenu", open);
  let hasMenu = true;
  one(body, ".toggle").addEventListener("click", () => {
    hasMenu = !hasMenu;
    const next = document.createElement("div");
    next.className = "card";
    next.textContent = "Card";
    if (hasMenu) next.addEventListener("contextmenu", open);
    card.replaceWith(next);
    card = next;
  });
  for (const id of ["reply", "archive", "delete"])
    one(body, `#${id}`).addEventListener("click", () => push(id));
  return cleanup;
}
