import { mount, one } from "./mount.ts";

export default function Reading(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    "<h1>Inbox</h1>",
    '<ul aria-label="Messages"><li>First</li> <li><a href="/second">Second</a></li> <li>Third <ol><li>Nested</li></ol></li></ul>',
    "<button>Compose</button>",
    '<div aria-actions="archive">Draft</div>',
    '<button id="archive">Archive</button>',
  ]);
  one(body, "button").addEventListener("contextmenu", (event) =>
    event.preventDefault(),
  );
  return cleanup;
}
